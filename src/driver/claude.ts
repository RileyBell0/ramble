/**
 * Claude's route: the speaker's, and any other step's that is set to a Claude model. Its calls go to the address in
 * `HARNESS_CLAUDE_URL`: the console's own, which holds the calls of every run it started to what the account can take
 * (`tools/console/claude-calls.ts`), or a stand-in's. With none, they go to Anthropic on this process's own key.
 *
 * Everything the SDK would try again it is told not to: a fault of the service is given back as busy (`busyOf`), for
 * the driver's one ladder. Replies are streamed, since a long one not streamed would time out.
 */

import Anthropic from "@anthropic-ai/sdk";
import type { Reply, ToolCall } from "../shared/model.ts";
import type { ModelMessage, Request, ToolSpec } from "../shared/request.ts";
import {
  CONNECTION_CODES,
  type Refused,
  type Route,
  retryAfter,
  type Sent,
  TOO_LONG,
  TooLongError,
  type Used,
} from "./driver.ts";
import { cacheWrites, costOf, type Usage } from "./prices.ts";
import { MAX_OPTIONAL, optionalCount, strictSchema } from "./strict.ts";

const ANTHROPIC = "https://api.anthropic.com";

/**
 * How long a streamed reply may go silent, in ms, before it is given up and sent again. It is silence that is timed,
 * never length: the API sends pings seconds apart while the model works, so a stream silent this long has stopped.
 * (The SDK's own timeout covers only the wait for the headers.)
 */
const STREAM_QUIET_MS = 5 * 60_000;

/** A streamed reply gone silent past its limit: a fault of the service. */
class StreamQuiet extends Error {
  override readonly name = "StreamQuiet";
  constructor(ms: number) {
    super(`the reply's stream was silent for ${Math.round(ms / 1000)} s`);
  }
}

/** The `fetch` the SDK takes. */
type SdkFetch = NonNullable<NonNullable<ConstructorParameters<typeof Anthropic>[0]>["fetch"]>;

/**
 * `fetch`, but a streamed reply's body fails once it has been silent `quietMs`. The body is watched, not the SDK's
 * events, because the SDK drops the pings.
 */
function quietLimit(inner: SdkFetch, quietMs: number): SdkFetch {
  return async (url, init) => {
    const reply = await inner(url, init);
    if (reply.body === null || !(reply.headers.get("content-type") ?? "").includes("text/event-stream")) {
      return reply;
    }
    const reader = reply.body.getReader();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const silent = new Promise<"silent">((done) => {
          timer = setTimeout(() => done("silent"), quietMs);
        });
        try {
          const got = await Promise.race([reader.read(), silent]);
          if (got === "silent") {
            controller.error(new StreamQuiet(quietMs));
            void reader.cancel().catch(() => undefined);
          } else if (got.done) {
            controller.close();
          } else {
            controller.enqueue(got.value);
          }
        } finally {
          clearTimeout(timer);
        }
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    });
    return new Response(body, { status: reply.status, statusText: reply.statusText, headers: reply.headers });
  };
}

/**
 * What the speaker is told on top of its instructions, on this route alone: what arrives for it comes in the user
 * role.
 */
const ON_CLAUDE = await Bun.file(new URL("./prompts/speaker-on-claude.md", import.meta.url)).text();

type ClaudeOptions = Readonly<{
  model: string;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  /** How long a cache entry lives. */
  cacheLife: "5m" | "1h";
  /**
   * False: only the instructions are marked for the cache, not the whole request. For a step answered in one reply,
   * whose request is never sent again longer: the write would be paid for and never read.
   */
  cacheWhole?: boolean;
  /**
   * A step other than the speaker: it goes without the speaker's paragraph (`ON_CLAUDE`), and its calls wait behind
   * the speaker's where the console holds them. Left out: the speaker.
   */
  step?: string;
}>;

/**
 * Whether `model` can be told which tool it must call. Opus and Sonnet, 5.5 and 5.6, answer such a request with an error,
 * so to them it goes without.
 */
function takesRequiredTool(model: string): boolean {
  return model.startsWith("claude-haiku-5");
}

type Block = Record<string, unknown>;
type ApiMessage = { role: "user" | "assistant" | "system"; content: Block[] | string };

/**
 * The messages after the instructions, as Claude's API takes them. Each tool result joins the user message after its
 * call, and an earlier reply goes back in Claude's own blocks, unchanged, where it has them.
 */
function apiMessagesOf(messages: readonly ModelMessage[]): ApiMessage[] {
  const apiMessages: ApiMessage[] = [];
  const toUser = (block: Block): void => {
    const last = apiMessages.at(-1);
    if (last?.role === "user" && Array.isArray(last.content)) {
      last.content.push(block);
    } else {
      apiMessages.push({ role: "user", content: [block] });
    }
  };
  for (const message of messages) {
    switch (message.role) {
      case "system":
        apiMessages.push({ role: "system", content: message.content });
        break;
      case "user":
        toUser({ type: "text", text: message.content });
        break;
      case "assistant": {
        const content = Array.isArray(message.native)
          ? (message.native as Block[]) // cast: Claude's own blocks, as its reply gave them (one made through Claude Code has none)
          : [
              ...(message.content.trim() === "" ? [] : [{ type: "text", text: message.content }]),
              ...message.calls.map((call) => ({
                type: "tool_use",
                id: call.id,
                name: call.name,
                input: call.args,
              })),
            ];
        // (the API takes no empty assistant turn: one with nothing in it is left out, and the user messages either
        // side join)
        if (content.length > 0) {
          apiMessages.push({ role: "assistant", content });
        }
        break;
      }
      case "tool":
        toUser({ type: "tool_result", tool_use_id: message.callId, content: message.content });
        break;
    }
  }
  return apiMessages;
}

/**
 * The tools, by the model and all the tools of a request, that go without strict mode because their grammar was too
 * large together. Kept for the process.
 */
const GRAMMAR_LOOSE = new Map<string, Set<string>>();

/**
 * The tools as Claude takes them: strict where strict mode can take them, within the most optional properties a
 * request may have.
 */
function toolsOf(specs: readonly ToolSpec[], loose: ReadonlySet<string>): Block[] {
  let optional = 0;
  return specs.map((spec) => {
    const given =
      typeof spec.parameters === "object" && spec.parameters !== null
        ? (spec.parameters as Record<string, unknown>) // cast: a JSON-schema object
        : { type: "object", properties: {} };
    const fitted = strictSchema(given);
    const count = optionalCount(given);
    const strict = fitted.strict && optional + count <= MAX_OPTIONAL && !loose.has(spec.name);
    if (strict) {
      optional += count;
    }
    return {
      name: spec.name,
      description: spec.description,
      input_schema: strict ? fitted.schema : given,
      ...(strict ? { strict: true } : {}),
    };
  });
}

function clientOf(headers: Readonly<Record<string, string>>): Anthropic {
  const given = process.env["HARNESS_CLAUDE_URL"]?.trim();
  return new Anthropic({
    maxRetries: 0,
    fetch: quietLimit(fetch, STREAM_QUIET_MS),
    // (at the console's address the key is the console's to add)
    ...(given ? { baseURL: given, apiKey: "none" } : { baseURL: ANTHROPIC }),
    defaultHeaders: headers,
  });
}

export function claude({ model, effort, cacheLife, step, cacheWhole = true }: ClaudeOptions): Route {
  const client = clientOf(step === undefined ? {} : { "x-harness-step": step });
  const mark = { type: "ephemeral", ttl: cacheLife };
  const grammarKey = (tools: readonly ToolSpec[]): string => JSON.stringify([model, tools]);
  // each request's key among `GRAMMAR_LOOSE`, beside the request, not in it
  const keys = new WeakMap<object, string>();
  return {
    model,
    toWire: (request: Request) => {
      const [first, ...rest] = request.messages;
      const instructions =
        first?.role !== "system" ? "" : step === undefined ? `${first.content}\n\n${ON_CLAUDE.trim()}` : first.content;
      const key = grammarKey(request.tools);
      const wire = {
        model,
        // (the model's own most, so that nothing of ours cuts a reply)
        max_tokens: 128_000,
        ...(instructions.trim() === "" ? {} : { system: [{ type: "text", text: instructions, cache_control: mark }] }),
        messages: apiMessagesOf(first?.role === "system" ? rest : request.messages),
        ...(request.tools.length === 0 ? {} : { tools: toolsOf(request.tools, GRAMMAR_LOOSE.get(key) ?? new Set()) }),
        ...(request.require !== undefined && takesRequiredTool(model)
          ? { tool_choice: { type: "tool", name: request.require } }
          : {}),
        thinking: { type: "adaptive", display: "summarized" },
        output_config: { effort },
        ...(cacheWhole ? { cache_control: mark } : {}),
      };
      keys.set(wire, key);
      return wire;
    },
    send: async (given: unknown): Promise<Sent> => {
      const wire = given as Record<string, unknown>; // cast: made by toWire
      const key = keys.get(wire) ?? "";
      try {
        const answer = await streamed(client, wire);
        const first = (answer as { _first_at?: unknown })._first_at; // cast: read for one field
        return { kind: "answer", answer, ...(typeof first === "number" ? { first } : {}) };
      } catch (error) {
        if (error instanceof Anthropic.APIError && TOO_LONG.test(error.message)) {
          throw new TooLongError(`Claude: ${error.message}`, error.status ?? null);
        }
        const busy = busyOf(error);
        if (busy !== null) {
          return busy;
        }
        if (!(error instanceof Error && /compiled grammar is too large/i.test(error.message))) {
          throw error;
        }
        // the last strict tool goes loose, and the request is made again
        const tools = (wire["tools"] as Block[] | undefined) ?? []; // cast: as toWire made them
        const last = tools.findLast((tool) => tool["strict"] === true);
        if (last === undefined) {
          throw error;
        }
        GRAMMAR_LOOSE.set(key, new Set([...(GRAMMAR_LOOSE.get(key) ?? []), String(last["name"])]));
        return { kind: "again", why: "the strict tools' grammar is too large" };
      }
    },
    fromWire: (answer: unknown): Reply | Refused => {
      type Wire = {
        content: Block[];
        stop_reason: string;
        stop_details?: { category?: string | null; explanation?: string | null } | null;
        _request_id?: string | null;
      };
      const { content, stop_reason, stop_details, _request_id } = answer as Wire; // cast: the API's message, the request's id beside it (`streamed`)
      if (stop_reason === "refusal") {
        const why = `${stop_details?.category ?? "no category"}${stop_details?.explanation ? `: ${stop_details.explanation}` : ""}`;
        const id = _request_id ? `, request id ${_request_id}` : "";
        return { kind: "refused", said: `the API refused (${why})${id}` };
      }
      // (what it wrote never came to match a strict tool's schema, so a call in it may be cut short: none is run, and it
      // is asked again as any answer that is no reply is)
      if (stop_reason === "schema_enforcement_failed") {
        throw new Error("Claude: the reply did not come to match its tools' schemas");
      }
      const texts = (type: string, field: string, between: string): string =>
        content
          .filter((block) => block["type"] === type)
          .map((block) => String(block[field] ?? ""))
          .join(between);
      const calls = content
        .filter((block) => block["type"] === "tool_use")
        .map(
          (block): ToolCall => ({
            id: String(block["id"]),
            name: String(block["name"]),
            args: (block["input"] ?? {}) as Record<string, unknown>, // cast: Claude gives the input as an object
          }),
        );
      return {
        reasoning: texts("thinking", "thinking", "\n\n"),
        text: texts("text", "text", ""),
        calls,
        native: content,
        ...(stop_reason === "max_tokens" ? { stopped: "length" as const } : {}),
      };
    },
    // (priced by our own table: the API gives no cost)
    usedBy: (answer: unknown): Used => {
      const message = answer as { id?: string; usage?: Usage; _request_id?: string | null; _waited_ms?: number }; // cast: the API's message, with what `streamed` put beside it
      const usage: Usage = message.usage ?? { input_tokens: 0, output_tokens: 0 };
      const [five, hour] = cacheWrites(usage, cacheLife);
      return {
        model,
        id: message._request_id ?? message.id ?? null,
        in: usage.input_tokens,
        cacheRead: usage.cache_read_input_tokens ?? 0,
        cacheWrite: five + hour,
        out: usage.output_tokens,
        reasoning: null,
        usd: costOf(model, usage, cacheLife),
        ...(typeof message._waited_ms === "number" ? { queued: message._waited_ms / 1000 } : {}),
      };
    },
    example: (tool, args) => JSON.stringify({ name: tool, input: args }),
  };
}

/**
 * The request sent once as a stream -> its whole message, with what the log is told of it beside it: the request's
 * id, when the first piece came, and how long it waited its turn. A stream that failed after its stop reason had come
 * gives what came, the reply; any other failure is thrown as it came.
 */
async function streamed(client: Anthropic, wire: Record<string, unknown>): Promise<unknown> {
  const call = client.messages.stream(wire as unknown as Anthropic.MessageStreamParams); // cast: our wire is the API's params, fields newer than the SDK's types among them
  let first: number | undefined;
  call.once("streamEvent", () => {
    first = Date.now();
  });
  try {
    const message = await call.finalMessage();
    const waited = Number.parseFloat(call.response?.headers.get("x-harness-waited-ms") ?? "");
    return {
      ...message,
      _request_id: call.request_id ?? null,
      ...(first === undefined ? {} : { _first_at: first }),
      ...(Number.isNaN(waited) ? {} : { _waited_ms: waited }),
    };
  } catch (error) {
    const sofar = call.currentMessage;
    if (sofar?.stop_reason) {
      return sofar;
    }
    throw error;
  }
}

/**
 * A failure of the SDK's that is a fault of the service, as busy: a busy or failing status, the API's own error sent
 * part-way through a stream, a connection that failed or dropped, or silence. null: any other failure.
 */
function busyOf(error: unknown): Extract<Sent, { kind: "busy" }> | null {
  const why = error instanceof Error ? error.message : String(error);
  const cause = (error as { cause?: unknown } | null)?.cause; // cast: the SDK sets `cause` on a failed body's error
  if (error instanceof Anthropic.APIConnectionTimeoutError || cause instanceof StreamQuiet) {
    return { kind: "busy", why: cause instanceof StreamQuiet ? cause.message : why, silent: true };
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return { kind: "busy", why: `the connection failed: ${why}` };
  }
  if (error instanceof Anthropic.APIError) {
    const status = error.status;
    if (status === undefined) {
      return error.type === "overloaded_error" || error.type === "api_error"
        ? { kind: "busy", why: `the stream ended part-way: ${why}` }
        : null;
    }
    if (status === 408 || status === 429 || status >= 500) {
      const after = error.headers instanceof Headers ? retryAfter(error.headers, Date.now()) : null;
      return { kind: "busy", why: `Claude answered ${status}`, ...(after === null ? {} : { after }) };
    }
    return null;
  }
  if (!(error instanceof Anthropic.AnthropicError)) {
    return null;
  }
  const code = (cause as { code?: unknown } | null | undefined)?.code; // cast: read for one field
  return typeof code === "string" && CONNECTION_CODES.has(code)
    ? { kind: "busy", why: `the stream dropped part-way (${code})` }
    : null;
}
