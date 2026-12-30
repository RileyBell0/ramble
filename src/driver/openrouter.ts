/**
 * OpenRouter's route, in the OpenAI chat form: the thinker's model, and most of the other parts'. A reply is streamed
 * and put back together as the whole answer an unstreamed request gives.
 *
 * A refusal is read from the answer's fields, never from a reply's words (one error is known by its message,
 * `FLAGGED`). An answer that is no reply (not JSON, an error, no choice) is a failure, never a reply with nothing in
 * it: the thinker would take that for a rest.
 */

import { realMs } from "../lib/time-scale.ts";
import type { Reply, ToolCall } from "../shared/model.ts";
import type { ModelMessage, Request } from "../shared/request.ts";
import { type Refused, type Route, retryAfter, type Sent, TOO_LONG, TooLongError, type Used } from "./driver.ts";

/** OpenRouter's chat endpoint, or a rehearsal's stand-in for it. */
const URL = process.env["HARNESS_OPENROUTER_URL"]?.trim() || "https://openrouter.ai/api/v1/chat/completions";

/**
 * How long a streamed reply may go without a piece of itself, in seconds, before the request is given up and sent
 * again. It is silence that is timed, from the sending on, never length: a reply still arriving is never cut.
 * OpenRouter's keep-alive comments do not count, nor pieces with nothing in them, since either can come while a host
 * is stuck.
 *
 * A model whose reasoning is shown sends pieces from its first token on, so the wait is mostly for a host to read the
 * prompt, seconds in ordinary work. One whose reasoning is hidden may send nothing until it has done reasoning.
 */
const QUIET_SHOWN_SECONDS = 120;
const QUIET_HIDDEN_SECONDS = 180;
/** The same once a pause is asked: a reply that is coming is waited for, and a call gone silent does not hold the pause. */
const QUIET_AT_PAUSE_SECONDS = 60;
/** How many blank characters in a row are a reply run off, which is given up and sent again: a model can fall to writing
 * spaces inside a call and go on to the most it may write. */
const BLANK_RUN = 5_000;

/** Whether `model`'s reasoning is hidden, by its vendor. (Claude's never come here.) */
const reasoningHidden = (model: string): boolean => model.trim().toLowerCase().startsWith("openai/");

/** OpenRouter's `error_type`s for a request refused, by the model or a content filter. */
const REFUSED_TYPES: readonly unknown[] = ["refusal", "content_policy_violation"];

/**
 * Which hosts answer, the same for every request sent here, whatever the model and whichever part asks: a host
 * known to be good is used by all of them, and one known to be bad by none.
 *
 * `TRUSTED`: the only hosts asked. Each has answered many calls of a long chat with nothing found against it. A
 * model none of them serves has no host: its first request fails, and a host for it is added here. OpenAI serves the
 * GPT models; the rest serve DeepSeek.
 */
const TRUSTED: readonly string[] = ["openai", "crusoe", "deepinfra", "inference-net", "parasail"];

/**
 * `BLOCKED`: hosts never asked, kept by name so that none is trusted again unknowingly. `open-inference`; six that
 * answer 400 to a request whose history holds a call with arguments that are not a JSON object, since a malformed
 * call goes back as the model wrote it; Makora, whose answers carried the thinker's `discuss` calls without their
 * `text`; Fireworks, where DeepSeek's thinking came as the reply's text and ran away, one line said over thousands
 * of times, and which seems to move system messages to the top; Alibaba, which copied a stretch out where it was asked
 * to jot from it. The last line's run DeepSeek at 4 bits.
 */
const BLOCKED: readonly string[] = [
  ...["open-inference", "relace", "coreweave", "cohere", "google-vertex", "baidu", "makora", "fireworks", "alibaba"],
  ...["primalabs", "modelrun", "wafer", "pearl-research", "hyperbolic", "sail-research", "inceptron"],
];

/** The precisions a host may run a model at: 8 bits and up, or not stated, which is let through for a closed model's
 * host, since it states none; every trusted host of an open model states its own. A trusted host's 4-bit build of a
 * model is not that model. */
const PRECISIONS: readonly string[] = ["fp8", "mxfp8", "fp16", "bf16", "fp32", "unknown"];

/** The most paid, in dollars a million tokens: over the dearest trusted host's price, and well under what the same
 * models cost on a host's fast tier. */
const MOST_PAID = { prompt: 0.25, completion: 1 } as const;

/** Among the trusted, the cheapest that can answer is asked first. Naming an order of our own also keeps a
 * conversation on the host that holds its cache: left to itself OpenRouter ranks the hosts afresh for every request
 * that has tools, and may move a conversation to another host part-way, whose cache is cold. */
const FIRST = "price";

type OpenRouterOptions = Readonly<{
  model: string;
  /** The reasoning effort asked; left out, the provider's default. */
  effort?: string;
  /** Reasoning asked for at the provider's default effort, where no effort is named. */
  reasoningOn?: boolean;
  /** The most a reply may be, in tokens, asked so that no host's smaller default cuts it. */
  maxTokens?: number;
}>;

/**
 * One message in the OpenAI chat form; null: not sent.
 *
 * A call goes back as the model wrote it, unreadable arguments as their own text. One that named no tool is no call
 * the API would take, so what it wrote is put after the reply's text and its result is left out (`unnamed`: the ids
 * of such calls); a reply left with no call then goes without its reasoning, as any that made none.
 *
 * Reasoning the model hides comes encrypted (`reasoning_details`). It goes back unchanged, to the model that gave it
 * only, so that the model does not begin each round with no reasoning of its own. No readable `reasoning` goes beside
 * it, since the details hold any summary already.
 */
function messageOf(message: ModelMessage, unnamed: ReadonlySet<string>, model: string): unknown {
  switch (message.role) {
    case "system":
    case "user":
      return { role: message.role, content: message.content };
    case "assistant": {
      const named = message.calls.filter((call) => call.name !== "");
      const folded = message.calls.filter((call) => call.name === "");
      const content =
        folded.length === 0
          ? message.content
          : [message.content.trim(), ...folded.map((call) => JSON.stringify({ name: "", arguments: call.raw }).trim())]
              .filter((one) => one !== "")
              .join("\n\n");
      const goes = !(folded.length > 0 && named.length === 0);
      const hidden = goes ? hiddenReasoning(message.native, model) : {};
      const reasoning = goes && hidden.reasoning_details === undefined ? message.reasoning : null;
      return {
        role: "assistant",
        content,
        ...(reasoning === null ? {} : { reasoning }),
        ...hidden,
        ...(named.length === 0
          ? {}
          : {
              tool_calls: named.map((call) => ({
                id: call.id,
                type: "function",
                function: { name: call.name, arguments: call.raw ?? JSON.stringify(call.args) },
              })),
            }),
      };
    }
    case "tool":
      return unnamed.has(message.callId)
        ? null
        : { role: "tool", tool_call_id: message.callId, content: message.content };
  }
}

/**
 * A call as the model gave it: its arguments read as JSON, or marked unreadable where they are no object. Their text
 * is kept where it must go back as written.
 */
function callOf(given: { id: string; function: { name: string; arguments?: string } }): ToolCall {
  const written = given.function.arguments;
  const raw = written === undefined ? {} : { raw: written };
  const unnamed = given.function.name === "" ? raw : {};
  try {
    const args: unknown = JSON.parse(written || "{}");
    return typeof args === "object" && args !== null && !Array.isArray(args)
      ? { id: given.id, name: given.function.name, args: args as Record<string, unknown>, ...unnamed } // cast: an object, checked
      : { id: given.id, name: given.function.name, args: {}, unreadable: "its arguments were not an object", ...raw };
  } catch {
    return { id: given.id, name: given.function.name, args: {}, unreadable: "its arguments were not JSON", ...raw };
  }
}

/** A reply's encrypted reasoning as it is kept in `Reply.native`, with the model that gave it. */
type Hidden = Readonly<{ openRouterModel: string; reasoningDetails: unknown[] }>;

/** The encrypted reasoning to send back with a reply, where it has some and `model` gave it. */
function hiddenReasoning(native: unknown, model: string): { reasoning_details?: unknown[] } {
  if (typeof native !== "object" || native === null) {
    return {};
  }
  const hidden = native as Partial<Hidden>; // cast: only `fromWire` below puts it there
  return hidden.openRouterModel === model && Array.isArray(hidden.reasoningDetails)
    ? { reasoning_details: hidden.reasoningDetails }
    : {};
}

/** The ids of the calls in `messages` that named no tool. */
function unnamedIn(messages: readonly ModelMessage[]): Set<string> {
  return new Set(
    messages.flatMap((message) =>
      message.role === "assistant" ? message.calls.filter((call) => call.name === "").map((call) => call.id) : [],
    ),
  );
}

type Json = Record<string, unknown>;
const asObject = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {}; // cast: checked an object

/**
 * OpenAI's error for a prompt its own filter turned down, as OpenRouter passes it on: with none of the fields that
 * say a refusal, so it is known by its message. (It is the provider's error, not a reply's words.)
 */
const FLAGGED = /^Invalid prompt: your prompt was flagged as potentially violating/i;

/** The refusal an error says, with its words where it gives them; null: it says none. */
function refusedBy(error: unknown): string | null {
  const { message } = asObject(error);
  const metadata = asObject(asObject(error)["metadata"]);
  const said = typeof message === "string" && message !== "" ? `: ${message}` : "";
  if (REFUSED_TYPES.includes(metadata["error_type"])) {
    return `${String(metadata["error_type"])}${said}`;
  }
  if (Array.isArray(metadata["reasons"]) && typeof metadata["flagged_input"] === "string") {
    return `moderation${said}`;
  }
  if (typeof message === "string" && FLAGGED.test(message)) {
    return `invalid_prompt${said}`;
  }
  return null;
}

/** The answer's refusal, by its fields alone, in words; null: none. */
function refusalOf(answer: Json): string | null {
  const choice = asObject((answer["choices"] as unknown[] | undefined)?.[0]); // cast: a list where given
  const message = asObject(choice["message"]);
  const calls = message["tool_calls"];
  const said = typeof message["refusal"] === "string" && message["refusal"] !== "" ? message["refusal"] : null;
  const why =
    refusedBy(answer["error"]) ??
    refusedBy(choice["error"]) ??
    (choice["finish_reason"] === "content_filter" ? `content_filter${said === null ? "" : `: ${said}`}` : null) ??
    (said !== null && !(Array.isArray(calls) && calls.length > 0) ? `refusal: ${said}` : null);
  if (why === null) {
    return null;
  }
  const id = typeof answer["id"] === "string" && answer["id"] !== "" ? `, request id ${answer["id"]}` : "";
  return `OpenRouter: the API refused (${why})${id}`;
}

/**
 * An answer that is no reply, though it may have come with an OK status. `status`: the code its error gave, by which
 * the driver tells a fault of the service.
 */
export class ProviderError extends Error {
  override readonly name = "ProviderError";
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
  }
}

/** An answer's error, thrown with its own code as the status, else the answer's. */
function errorOf(error: unknown, status: number | null): ProviderError | TooLongError {
  const { message, code } = asObject(error);
  const coded = typeof code === "number" ? code : /^\d{3}$/.test(String(code ?? "")) ? Number(code) : null;
  if (typeof message === "string" && TOO_LONG.test(message)) {
    return new TooLongError(`OpenRouter: ${message} (${String(code ?? "")})`, coded ?? status);
  }
  return new ProviderError(
    `OpenRouter: ${typeof message === "string" ? message : "an error"} (${String(code ?? "")})`,
    coded ?? status,
  );
}

/** Why the route cannot be used, asked as a run starts; null: it can. */
export function openRouterFault(): string | null {
  return process.env["OPENROUTER_API_KEY"]?.trim() ? null : "OPENROUTER_API_KEY is not set";
}

/**
 * Whether `model` is one of Claude's, by its id: OpenRouter's name for it (`anthropic/...`) or the Claude API's
 * (`claude...`). Those go by Claude's own route.
 */
export function isClaudeModel(model: string): boolean {
  const id = model.trim().toLowerCase();
  const slash = id.lastIndexOf("/");
  return id.slice(0, Math.max(slash, 0)) === "anthropic" || id.slice(slash + 1).startsWith("claude");
}

/** What a run is told where a Claude model is named for this route. */
export const CLAUDE_ON_OPENROUTER =
  "is a Claude model, and Claude models go by Claude's own route, never through OpenRouter: name a model of another vendor here";

/**
 * The request sent once, its reply streamed and put back together.
 *
 *   busy      a busy status; a stream that ended before its reply did; one that writes only blanks, or is silent past `quietSeconds`, marked so (closing it also stops the host's work, and its billing where OpenRouter can)
 *   answer    a whole reply, one whose finish had come before the silence included; a refusal given as an error
 *   fails     any other status, or an answer that is not JSON
 */
async function sendOnce(wire: unknown, quietSeconds: number, stop: AbortSignal): Promise<Sent> {
  const connection = new AbortController();
  const pieces: unknown[] = [];
  // (when the first piece came, in ms)
  let first: number | undefined;
  const firstOf = (): { first?: number } => (first === undefined ? {} : { first });

  // a try given up: the wait ends with it, whatever the connection does
  const { promise: givenUp, resolve: endedAs } = Promise.withResolvers<Sent>();
  const giveUp = (as: Sent): void => {
    endedAs(as);
    connection.abort();
  };

  // the silence, timed from the last piece that said something
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastHeard = Date.now();
  const listen = (): void => {
    clearTimeout(timer);
    const seconds = stop.aborted ? Math.min(quietSeconds, QUIET_AT_PAUSE_SECONDS) : quietSeconds;
    timer = setTimeout(
      () => {
        const sofar = assembled(pieces);
        giveUp(
          sofar.finished
            ? { kind: "answer", answer: sofar.answer, ...firstOf() }
            : { kind: "busy", why: `OpenRouter's stream was silent for ${seconds} s`, silent: true },
        );
      },
      Math.max(0, lastHeard + realMs(seconds) - Date.now()),
    );
  };

  let blanks = 0;
  const read = async (): Promise<Sent> => {
    const response = await fetch(URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${process.env["OPENROUTER_API_KEY"] ?? ""}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(wire),
      signal: connection.signal,
    });
    if (
      !response.ok ||
      response.body === null ||
      !(response.headers.get("content-type") ?? "").includes("event-stream")
    ) {
      return await readWhole(response);
    }
    for await (const data of dataOf(response.body)) {
      if (data === "[DONE]") {
        break;
      }
      first ??= Date.now();
      let piece: unknown;
      try {
        piece = JSON.parse(data);
      } catch {
        throw new ProviderError(`OpenRouter: a piece of the stream that is not JSON: ${data.slice(0, 120)}`);
      }
      pieces.push(piece);
      if (saysSomething(piece)) {
        lastHeard = Date.now();
        listen();
      }
      const wrote = writtenIn(piece);
      const end = wrote.length - wrote.trimEnd().length;
      blanks = end === wrote.length ? blanks + end : end;
      if (blanks >= BLANK_RUN) {
        giveUp({ kind: "busy", why: `the reply ran off into blanks, ${blanks} in a row`, silent: true });
      }
    }
    // (a reply whose finish never came is no reply)
    const whole = assembled(pieces);
    return whole.finished
      ? { kind: "answer", answer: whole.answer, ...firstOf() }
      : { kind: "busy", why: "OpenRouter's stream ended before its reply did" };
  };

  listen();
  stop.addEventListener("abort", listen, { once: true });
  try {
    const reading = read();
    // (once it is given up, how the reading ends is nobody's)
    reading.catch(() => undefined);
    return await Promise.race([reading, givenUp]);
  } finally {
    clearTimeout(timer);
    stop.removeEventListener("abort", listen);
  }
}

/** The text a piece of a stream adds, of the reply's own or of a call's arguments. */
function writtenIn(piece: unknown): string {
  const { choices } = asObject(piece);
  const { content, tool_calls } = asObject(asObject(Array.isArray(choices) ? choices[0] : undefined)["delta"]);
  const called = (Array.isArray(tool_calls) ? tool_calls : []).map(
    (one) => asObject(asObject(one)["function"])["arguments"],
  );
  return [content, ...called].filter((one) => typeof one === "string").join("");
}

/** Whether a piece of a stream brings anything of the reply: some of its words, a call, its finish, or an error. */
function saysSomething(piece: unknown): boolean {
  const { choices, error, usage } = asObject(piece);
  const choice = asObject(Array.isArray(choices) ? choices[0] : undefined);
  const { content, reasoning, refusal, tool_calls, reasoning_details } = asObject(choice["delta"]);
  // (hidden reasoning is in one of these, by its kind)
  const thought = (Array.isArray(reasoning_details) ? reasoning_details : [])
    .map(asObject)
    .flatMap((one) => [one["data"], one["text"], one["summary"]]);
  const called = Array.isArray(tool_calls) && tool_calls.length > 0;
  return (
    called ||
    [error, usage, choice["finish_reason"], choice["error"], content, reasoning, refusal, ...thought].some(
      (one) => one !== null && one !== undefined && one !== "",
    )
  );
}

/**
 * The `data:` of each event of a server-sent stream, in order. Events end at a blank line; a line beginning `:` is a
 * comment, passed over; several `data:` lines of one event are joined by a newline.
 */
export async function* dataOf(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let held = "";
  let data: string[] = [];
  const lineOf = function* (line: string): Generator<string> {
    if (line === "") {
      if (data.length > 0) {
        yield data.join("\n");
      }
      data = [];
      return;
    }
    if (line.startsWith(":")) {
      return;
    }
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (field === "data") {
      data.push(value);
    }
  };
  for await (const bytes of body) {
    held += decoder.decode(bytes, { stream: true });
    const lines = held.split(/\r\n|\r|\n/);
    // (the last may be a line cut by the chunk's end, or a lone `\r` whose `\n` is still to come)
    held = lines.pop() ?? "";
    for (const line of lines) {
      yield* lineOf(line);
    }
  }
  held += decoder.decode();
  for (const line of [...held.split(/\r\n|\r|\n/), ""]) {
    yield* lineOf(line);
  }
}

/**
 * A stream's pieces put back together as the answer an unstreamed request gives. Texts and a call's arguments are
 * joined as they came, calls by their `index`, reasoning details by their `index` and type; any other field is as it
 * was last given. `finished`: its finish came, or an error did.
 */
export function assembled(pieces: readonly unknown[]): { answer: Record<string, unknown>; finished: boolean } {
  const top: Json = {};
  const message: Json = { role: "assistant" };
  const choice: Json = { index: 0 };
  let chose = false;
  const calls = new Map<number, Json & { function: Json }>();
  const details: Json[] = [];
  const runOn = (into: Json, field: string, piece: unknown): void => {
    if (typeof piece === "string") {
      into[field] = (typeof into[field] === "string" ? into[field] : "") + piece;
    }
  };
  for (const piece of pieces) {
    const { choices, object: _object, ...rest } = asObject(piece);
    Object.assign(top, rest);
    if (!Array.isArray(choices) || choices.length === 0) {
      continue;
    }
    chose = true;
    const given = asObject(choices[0]);
    const delta = asObject(given["delta"]);
    for (const field of ["content", "reasoning", "refusal"]) {
      runOn(message, field, delta[field]);
    }
    for (const field of ["finish_reason", "native_finish_reason"]) {
      if (typeof given[field] === "string") {
        choice[field] = given[field];
      }
    }
    if (given["error"] !== undefined && given["error"] !== null) {
      choice["error"] = given["error"];
    }
    for (const one of Array.isArray(delta["tool_calls"]) ? delta["tool_calls"] : []) {
      const call = asObject(one);
      const index = typeof call["index"] === "number" ? call["index"] : calls.size;
      const had = calls.get(index) ?? { id: "", type: "function", function: { name: "" } };
      const fn = asObject(call["function"]);
      if (typeof call["id"] === "string" && call["id"] !== "") {
        had["id"] = call["id"];
      }
      if (typeof call["type"] === "string") {
        had["type"] = call["type"];
      }
      if (typeof fn["name"] === "string" && fn["name"] !== "") {
        had.function["name"] = fn["name"];
      }
      runOn(had.function, "arguments", fn["arguments"]);
      calls.set(index, had);
    }
    for (const one of Array.isArray(delta["reasoning_details"]) ? delta["reasoning_details"] : []) {
      const detail = asObject(one);
      const same = details.find(
        (had) => detail["index"] !== undefined && had["index"] === detail["index"] && had["type"] === detail["type"],
      );
      if (same === undefined) {
        details.push({ ...detail });
        continue;
      }
      for (const [field, value] of Object.entries(detail)) {
        if (field === "text" || field === "summary" || field === "data") {
          runOn(same, field, value);
        } else if (value !== null && value !== undefined) {
          same[field] = value;
        }
      }
    }
  }
  const finishedBy = typeof choice["finish_reason"] === "string";
  const errored = (top["error"] !== undefined && top["error"] !== null) || choice["error"] !== undefined;
  return {
    answer: {
      ...top,
      object: "chat.completion",
      choices: chose
        ? [
            {
              ...choice,
              message: {
                content: null,
                reasoning: null,
                ...message,
                ...(details.length === 0 ? {} : { reasoning_details: details }),
                ...(calls.size === 0
                  ? {}
                  : { tool_calls: [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call) }),
              },
            },
          ]
        : [],
    },
    finished: finishedBy || errored,
  };
}

/** An answer that is not a stream, read whole: a status not OK, or an error page. */
async function readWhole(response: Response): Promise<Sent> {
  // (the body first, then its JSON: a connection dropped part-way fails here, by its code, as a fault of the service)
  const text = await response.text();
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // (not JSON)
  }
  if (response.ok) {
    if (body === null) {
      // (a host's error page)
      throw new ProviderError(`OpenRouter: HTTP ${response.status}, not JSON: ${text.slice(0, 120)}`);
    }
    return { kind: "answer", answer: body };
  }
  if (response.status === 408 || response.status === 429 || response.status >= 500) {
    const after = retryAfter(response.headers, Date.now());
    return { kind: "busy", why: `OpenRouter answered ${response.status}`, ...(after === null ? {} : { after }) };
  }
  if (refusedBy(asObject(body)["error"]) !== null) {
    return { kind: "answer", answer: body };
  }
  const error = asObject(body)["error"];
  if (error !== undefined && error !== null) {
    throw errorOf(error, response.status);
  }
  throw new ProviderError(
    body === null
      ? `OpenRouter: HTTP ${response.status}, not JSON: ${text.slice(0, 120)}`
      : `OpenRouter: HTTP ${response.status}: ${text.slice(0, 120)}`,
    response.status,
  );
}

/** A count as the answer gives it: a number, else none. */
const countOf = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** What an answer used, as its `usage` says. The cost is OpenRouter's own figure. */
function usedBy(model: string, given: unknown): Used {
  const answer = asObject(given);
  const usage = asObject(answer["usage"]);
  const prompt = asObject(usage["prompt_tokens_details"]);
  const cacheRead = countOf(prompt["cached_tokens"]);
  const reasoning = asObject(usage["completion_tokens_details"])["reasoning_tokens"];
  const cost = usage["cost"];
  return {
    model,
    id: typeof answer["id"] === "string" ? answer["id"] : null,
    in: Math.max(0, countOf(usage["prompt_tokens"]) - cacheRead),
    cacheRead,
    cacheWrite: countOf(prompt["cache_write_tokens"]),
    out: countOf(usage["completion_tokens"]),
    reasoning: typeof reasoning === "number" ? reasoning : null,
    usd: typeof cost === "number" && Number.isFinite(cost) ? cost : null,
    ...(typeof answer["provider"] === "string" ? { host: answer["provider"] } : {}),
  };
}

export function openRouter({ model, effort, reasoningOn, maxTokens }: OpenRouterOptions): Route {
  return {
    model,
    usedBy: (answer) => usedBy(model, answer),
    toWire: (request: Request) => ({
      model,
      messages: ((unnamed) =>
        request.messages.map((message) => messageOf(message, unnamed, model)).filter((one) => one !== null))(
        unnamedIn(request.messages),
      ),
      // (no `tools` field where there are none)
      ...(request.tools.length === 0
        ? {}
        : {
            tools: request.tools.map((tool) => ({
              type: "function",
              function: { name: tool.name, description: tool.description, parameters: tool.parameters },
            })),
          }),
      ...(request.require === undefined
        ? {}
        : { tool_choice: { type: "function", function: { name: request.require } } }),
      ...(effort !== undefined
        ? { reasoning: { effort } }
        : reasoningOn === true
          ? { reasoning: { enabled: true } }
          : {}),
      ...(maxTokens === undefined ? {} : { max_tokens: maxTokens }),
      provider: { only: TRUSTED, ignore: BLOCKED, quantizations: PRECISIONS, max_price: MOST_PAID, sort: FIRST },
      // (usage and cost come on the last piece, nothing asked)
      stream: true,
    }),
    send: (wire, stop) => sendOnce(wire, reasoningHidden(model) ? QUIET_HIDDEN_SECONDS : QUIET_SHOWN_SECONDS, stop),
    fromWire: (given: unknown): Reply | Refused => {
      const answer = asObject(given);
      const refused = refusalOf(answer);
      if (refused !== null) {
        return { kind: "refused", said: refused };
      }
      // an error, or no choice: no reply
      const error = answer["error"];
      if (error !== undefined && error !== null) {
        throw errorOf(error, null);
      }
      const first = (answer["choices"] as unknown[] | undefined)?.[0]; // cast: a list where given
      if (typeof first !== "object" || first === null || typeof asObject(first)["message"] !== "object") {
        throw new ProviderError("OpenRouter: a response with no choice");
      }
      const choice = asObject(first);
      // (a reply broken off part-way is no reply)
      if (choice["finish_reason"] === "error") {
        throw errorOf(choice["error"] ?? { message: "the reply broke off part-way", code: 502 }, null);
      }
      const message = asObject(choice["message"]);
      const calls = (message["tool_calls"] as Parameters<typeof callOf>[0][] | undefined) ?? []; // cast: the provider's JSON
      const details = message["reasoning_details"];
      const hidden: Hidden | null =
        Array.isArray(details) &&
        details.some(
          (one) => typeof one === "object" && one !== null && asObject(one)["type"] === "reasoning.encrypted",
        )
          ? { openRouterModel: model, reasoningDetails: details }
          : null;
      return {
        reasoning: typeof message["reasoning"] === "string" ? message["reasoning"] : "",
        text: typeof message["content"] === "string" ? message["content"] : "",
        calls: calls.map(callOf),
        ...(choice["finish_reason"] === "length" ? { stopped: "length" as const } : {}),
        ...(hidden === null ? {} : { native: hidden }),
      };
    },
    // a call as the OpenAI chat form writes one: its name and its arguments
    example: (tool, args) => JSON.stringify({ name: tool, arguments: args }),
  };
}
