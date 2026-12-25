/**
 * The rehearsal's stand-in providers: one local HTTP server that answers `src/`'s real drivers in the providers' own
 * wire shapes, from a script (`script.ts`), so a real run can be walked through with real containers, store and files
 * and no spend. Development only, never part of a run.
 *
 *   POST /api/v1/chat/completions  OpenRouter's chat form, streamed: the thinker and every part not on Claude
 *                                  (`HARNESS_OPENROUTER_URL=http://127.0.0.1:<port>/api/v1/chat/completions`)
 *   POST /v1/messages              Anthropic's Messages API, streamed: the speaker and the parts on Claude
 *                                  (`HARNESS_CLAUDE_URL=http://127.0.0.1:<port>`)
 *   POST /api/embed                Ollama's embed form: deterministic 1,024-long vectors (`HARNESS_EMBED_URL`)
 *   POST /read                     the state reader's form: a deterministic vector a part (`HARNESS_STATE_URL`)
 *   GET  /health, /api/tags        the state reader's and the embedder's word on themselves, asked before a run starts
 *   GET  /control                  the switches and what was asked of each part so far
 *   POST /control                  {"reset": true} | {"slow": seconds, "part"?, "times"?} | {"release": true} |
 *                                  {"cutter": "first" | "latest"} |
 *                                  {"fail": {"part", "status", "times", "as", "retry_after_ms"}} |
 *                                  {"refuse": part} | {"speaker_timeout": seconds} | {"clear": true}: each
 *                                  applies to the NEXT call(s) of that part
 *
 * `bun tools/rehearsal/standin.ts --port N [--log FILE]`: a line a request in FILE (the part, the answer's shape). It
 * reaches no other host: it only answers.
 */

import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import {
  type Answer,
  at,
  type Call,
  DREAMER_ANSWERS,
  DREAMER_STAGES,
  type DreamerAnswer,
  dreamerAnswer,
  dreamerProposes,
  NOTHING,
  othersAnswer,
  PARTS,
  type Part,
  partOf,
  type Seen,
  speakerAnswer,
  THINKER_PAUSE_ANSWER,
  thinkerAnswer,
} from "./script.ts";

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const PORT = Number(option("--port") ?? "18731");
const LOG = option("--log");

/** The switches, each for the next call(s) of a part, and the thinker's place in its script. */
type Switches = {
  /** the thinker's next scripted step (0 first) */
  thinkerNext: number;
  /**
   * the parts whose next calls answer slowly, each with the seconds it waits and how many of its next calls (the
   * thinker unless `/control` names another part; 1 unless it says how many; several parts at once, for case 16's
   * learning and dreamer both slow)
   */
  slow: Partial<Record<Part, { seconds: number; times: number }>>;
  /** the cutter proposes the first place marked rather than the latest, so closed blocks are small */
  cutFirst: boolean;
  /** the next `times` calls of `part` answered with HTTP `status` */
  fail: { part: Part; status: number; times: number; as?: FailAs; retryAfterMs?: number } | null;
  /** the next call of each of these parts refused, in its provider's shape */
  refuse: Part[];
  /** calls asked of each part so far */
  asked: Record<string, number>;
  /** steps the thinker asked for that the request shows it had already (a step done twice) */
  repeats: string[];
  /** the dreamer acts (`{"dreamer": "act"}`; off, it answers nothing), and its next stage of acts */
  dreamerActs: boolean;
  dreamerStage: number;
  /** how many stages it may act up to (`"up_to"` on the switch; all of them by default) */
  dreamerUpTo: number;
  /** how the dreamer answers the next questions for a proposal, in turn (`{"dreamer_answers": [...]}`;
   * none left: `done`) */
  dreamerAnswers: DreamerAnswer[];
  /** the speaker's waits carry `timeout: seconds` until cleared (`{"speaker_timeout": seconds}`; null: they carry none) */
  speakerTimeout: { seconds: number } | null;
};

/**
 * How a failed call fails, where not by its status, for the driver's faults: `drop`, the connection dropped before an
 * answer (the client's fetch fails, ECONNRESET); on Claude's wire, `midstream`, an `overloaded_error` event after the
 * stream has begun, and `cut`, the stream's connection dropped after its first event; on OpenRouter's `error`, an error
 * event part-way, its code the switch's status; `silent`, the stream begun and then keep-alive comments alone, a stuck
 * host; `no choices`, a stream with no choice in it; `not json`, an OK answer that is an error page; `too long`, a
 * request over the model's window, answered as OpenRouter answers one (a 400 whose message gives the model's maximum
 * context length), for the dreamer's area not made.
 */
const FAIL_AS = ["drop", "midstream", "cut", "error", "no choices", "not json", "silent", "too long"] as const;
type FailAs = (typeof FAIL_AS)[number];

const fresh = (): Switches => ({
  thinkerNext: 0,
  slow: {},
  cutFirst: false,
  fail: null,
  refuse: [],
  asked: {},
  repeats: [],
  dreamerActs: false,
  dreamerStage: 0,
  dreamerUpTo: DREAMER_STAGES,
  dreamerAnswers: [],
  speakerTimeout: null,
});
let switches = fresh();

const log = (line: Record<string, unknown>): void => {
  if (LOG !== undefined) {
    appendFileSync(LOG, `${JSON.stringify({ at: Date.now() / 1000, ...line })}\n`);
  }
};

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

// -- the two wires read into one plain form -------------------------------------------------------------------------------

/** An OpenRouter request as the script reads it. */
function seenOpenRouter(body: unknown): Seen {
  const messages = list(at(body, "messages")).map((message) => {
    const calls = list(at(message, "tool_calls"));
    return {
      role: text(at(message, "role")),
      text: text(at(message, "content")),
      calls: calls.map(
        (call): Call => ({
          name: text(at(at(call, "function"), "name")),
          args: parsedArgs(at(at(call, "function"), "arguments")),
        }),
      ),
      callIds: calls.map((call) => text(at(call, "id"))),
      ...(at(message, "tool_call_id") === undefined ? {} : { answers: text(at(message, "tool_call_id")) }),
    };
  });
  return {
    system: messages.find((one) => one.role === "system")?.text ?? "",
    messages,
    tools: new Map(
      list(at(body, "tools")).map((tool) => [
        text(at(at(tool, "function"), "name")),
        at(at(tool, "function"), "parameters"),
      ]),
    ),
  };
}

function parsedArgs(value: unknown): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text(value) || "{}");
    return typeof parsed === "object" && parsed !== null ? Object.fromEntries(Object.entries(parsed)) : {};
  } catch {
    return {};
  }
}

/** A block's text, or a list of blocks' texts joined. */
const blockText = (content: unknown): string =>
  typeof content === "string"
    ? content
    : list(content)
        .map((block) => text(at(block, "text")))
        .join("\n");

/** A Claude request as the script reads it: each tool result a message of its own, as OpenRouter's are. */
function seenClaude(body: unknown): Seen {
  const messages: Seen["messages"][number][] = [];
  for (const message of list(at(body, "messages"))) {
    const role = text(at(message, "role"));
    const content = at(message, "content");
    // (Claude Code's own note of the machine it runs on, which it puts after what it was given)
    if (role === "system" && blockText(content).startsWith("# Environment")) {
      continue;
    }
    if (typeof content === "string") {
      messages.push({ role, text: content, calls: [], callIds: [] });
      continue;
    }
    if (role === "assistant") {
      const uses = list(content).filter((block) => at(block, "type") === "tool_use");
      messages.push({
        role,
        text: list(content)
          .filter((block) => at(block, "type") === "text")
          .map((block) => text(at(block, "text")))
          .join(""),
        calls: uses.map((block): Call => {
          const input = at(block, "input");
          return {
            name: text(at(block, "name")).replace(CLAUDE_CODE, ""),
            args: typeof input === "object" && input !== null ? Object.fromEntries(Object.entries(input)) : {},
          };
        }),
        callIds: uses.map((block) => text(at(block, "id"))),
      });
      continue;
    }
    for (const block of list(content)) {
      if (at(block, "type") === "tool_result") {
        messages.push({
          role: "tool",
          text: blockText(at(block, "content")),
          calls: [],
          callIds: [],
          answers: text(at(block, "tool_use_id")),
        });
      } else if (at(block, "type") === "text") {
        messages.push({ role, text: text(at(block, "text")), calls: [], callIds: [] });
      }
    }
  }
  return {
    system: blockText(at(body, "system")),
    messages,
    tools: new Map(
      list(at(body, "tools")).map((tool) => [
        text(at(tool, "name")).replace(CLAUDE_CODE, ""),
        at(tool, "input_schema"),
      ]),
    ),
  };
}

/** What Claude Code puts before the name of each of our tools (`src/driver/claude-code.ts`). */
const CLAUDE_CODE = "mcp__harness__";

// -- answering ------------------------------------------------------------------------------------------------------------

/** The thinker's step ids: `s<step>-<call>`, so a request shows which steps the thinker has (a step done twice shows). */
const STEP_ID = /^call-s(\d+)-\d+$/;

/** The answer to a request of `part`, and the ids its calls carry. */
function answerFor(part: Part, seen: Seen): { answer: Answer; ids: string[]; step?: number } {
  if (part === "thinker") {
    const step = switches.thinkerNext;
    const had = seen.messages
      .flatMap((one) => one.callIds)
      .flatMap((id) => {
        const match = STEP_ID.exec(id);
        return match === null ? [] : [Number(match[1])];
      });
    if (had.includes(step)) {
      switches.repeats.push(`step ${step} asked again while the request already holds it`);
    }
    switches.thinkerNext += 1;
    const answer = thinkerAnswer(step, seen);
    return { answer, ids: answer.calls.map((_, i) => `call-s${step}-${i}`), step };
  }
  const how = switches.dreamerAnswers[0];
  const proposing = part === "dreamer" && how !== undefined ? dreamerProposes(seen, how) : null;
  if (proposing !== null) {
    switches.dreamerAnswers.shift();
    return { answer: proposing, ids: [] };
  }
  const acted =
    part === "dreamer" && switches.dreamerActs && switches.dreamerStage < Math.min(DREAMER_STAGES, switches.dreamerUpTo)
      ? dreamerAnswer(seen, switches.dreamerStage)
      : null;
  if (acted !== null && acted.calls.length > 0) {
    switches.dreamerStage += 1;
  }
  const answer =
    acted !== null
      ? acted
      : part === "speaker"
        ? timedWait(speakerAnswer(seen))
        : part === "thinker-pause"
          ? THINKER_PAUSE_ANSWER
          : part === "thinker-cleanup" || part === "speaker-cleanup"
            ? { ...NOTHING, text: "" }
            : othersAnswer(part, seen, { cutFirst: switches.cutFirst });
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return { answer, ids: answer.calls.map((_, i) => `call-${part}-${stamp}-${i}`) };
}

/** A rough token count: a token about four characters. */
const tokens = (chars: number): number => Math.max(1, Math.ceil(chars / 4));

/** What a switch does to this call, if one is set for its part: fail it, refuse it, or nothing. */
function switched(part: Part): { fail: number; as?: FailAs; retryAfterMs?: number } | { refuse: true } | null {
  const fail = switches.fail;
  if (fail !== null && (fail.part === part || (fail.part === "thinker" && part.startsWith("thinker")))) {
    fail.times -= 1;
    if (fail.times <= 0) {
      switches.fail = null;
    }
    return {
      fail: fail.status,
      ...(fail.as === undefined ? {} : { as: fail.as }),
      ...(fail.retryAfterMs === undefined ? {} : { retryAfterMs: fail.retryAfterMs }),
    };
  }
  const at = switches.refuse.indexOf(part);
  if (at !== -1) {
    switches.refuse.splice(at, 1);
    return { refuse: true };
  }
  return null;
}

/** A connection dropped before its answer: a body that fails before its first byte, so Bun closes the socket. */
const dropped = (): Response =>
  new Response(
    new ReadableStream({
      pull(controller) {
        controller.error(new Error("stand-in: the connection dropped"));
      },
    }),
  );

/** A server-sent stream of OpenRouter's: each piece an event, keep-alive comments among them, `[DONE]` at the end. */
function sse(events: AsyncIterable<string> | Iterable<string>, onCancel: () => void = () => undefined): Response {
  const encoder = new TextEncoder();
  const iterator = (async function* () {
    yield* events;
  })();
  return new Response(
    new ReadableStream({
      async pull(controller) {
        const next = await iterator.next();
        if (next.done) {
          controller.close();
        } else {
          controller.enqueue(encoder.encode(next.value));
        }
      },
      cancel() {
        onCancel();
      },
    }),
    { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } },
  );
}
const KEEP_ALIVE = ": OPENROUTER PROCESSING\n\n";
const event = (data: unknown): string => `data: ${JSON.stringify(data)}\n\n`;

/** OpenRouter's chat form, streamed as the real service streams it. */
async function openRouter(request: Request): Promise<Response> {
  const body: unknown = await request.json();
  const seen = seenOpenRouter(body);
  const part = partOf(seen, false);
  switches.asked[part] = (switches.asked[part] ?? 0) + 1;
  const id = `gen-standin-${Date.now()}`;
  const piece = (delta: Record<string, unknown>, more: Record<string, unknown> = {}): Record<string, unknown> => ({
    id,
    provider: "StandIn",
    model: text(at(body, "model")),
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    choices: [{ index: 0, delta, finish_reason: null, native_finish_reason: null, ...more }],
  });
  const sw = switched(part);
  if (sw !== null && "fail" in sw && sw.as !== undefined) {
    log({ wire: "openrouter", part, failedAs: sw.as });
    switch (sw.as) {
      case "silent": {
        // (the stream begun, then keep-alives alone until the route gives up and closes it: a stuck host)
        let open = true;
        return sse(
          (async function* () {
            yield KEEP_ALIVE;
            yield event(piece({ role: "assistant", content: "" }));
            while (open) {
              await Bun.sleep(250);
              yield KEEP_ALIVE;
            }
          })(),
          () => {
            open = false;
            log({ wire: "openrouter", part, closedSilent: true });
          },
        );
      }
      case "error":
        // (an error part-way, after the 200, as OpenRouter's streaming page has it: its code the switch's status)
        return sse([
          event(piece({ role: "assistant", content: "", reasoning: "Starting to" })),
          event({
            ...piece({}, { finish_reason: "error" }),
            error: { code: sw.fail, message: "stand-in: Provider disconnected unexpectedly" },
          }),
          "data: [DONE]\n\n",
        ]);
      case "no choices":
        return sse([
          event({ id, provider: "StandIn", object: "chat.completion.chunk", choices: [] }),
          "data: [DONE]\n\n",
        ]);
      case "not json":
        return new Response("<html><body>stand-in: bad gateway</body></html>", {
          headers: { "content-type": "text/html" },
        });
      case "too long":
        return Response.json(
          {
            error: {
              message: `This endpoint's maximum context length is 400000 tokens. However, you requested about ${tokens(
                JSON.stringify(body).length,
              )} tokens. Please reduce the length of either one, or use the "middle-out" transform to compress your prompt automatically.`,
              code: 400,
            },
          },
          { status: 400 },
        );
      default:
        return dropped();
    }
  }
  if (sw !== null && "fail" in sw) {
    log({ wire: "openrouter", part, failed: sw.fail });
    return Response.json({ error: { message: "stand-in failure", code: sw.fail } }, { status: sw.fail });
  }
  if (sw !== null) {
    log({ wire: "openrouter", part, refused: true });
    return Response.json(
      {
        error: { message: "stand-in refusal: the request was refused", code: 403, metadata: { error_type: "refusal" } },
      },
      { status: 403 },
    );
  }
  // (the slow call logged as it arrives, and its answer marked `late`: an answer, not a request sent after it. While it
  // waits, a model at work: a space of reasoning every half second among the keep-alives, so the route's silence
  // limit, scaled in a rehearsal to under the wait, does not take it for a stuck host)
  const slow = switches.slow[part];
  const late = slow !== undefined;
  if (late) {
    slow.times -= 1;
    if (slow.times <= 0) {
      delete switches.slow[part];
    }
    log({ wire: "openrouter", part, slow: slow.seconds });
  }
  const sent = JSON.stringify(body).length;
  // (a slow answer whose caller goes away before it is given, a pause closing the request, is logged `gone`: it is out
  // no longer, and the rehearsal's rule for rest counts slow answers against those given or gone.
  // Without it, one abandoned would keep every later case from seeing the run at rest)
  let given = false;
  return sse(
    (async function* () {
      yield KEEP_ALIVE;
      yield event(piece({ role: "assistant", content: "" }));
      // (held until its seconds are up or the rehearsal says to let slow answers go, `release`: a case that only
      // needs the answer still out when something else happens lets it go the moment that has)
      const letGo = released;
      for (let waited = 0; late && waited < slow.seconds * 1000 && released === letGo; waited += 20) {
        await Bun.sleep(20);
        // (a piece every 60 ms: the run gives up a stream silent for its quiet seconds, which a rehearsal's time
        // scale shrinks to a few hundred milliseconds)
        if (waited % 60 === 0) {
          yield KEEP_ALIVE;
          yield event(piece({ reasoning: " " }));
        }
      }
      const { answer, ids, step } = answerFor(part, seen);
      given = true;
      log({
        wire: "openrouter",
        part,
        ...(late ? { late: true } : {}),
        ...(step === undefined ? {} : { step }),
        calls: answer.calls.map((one) => one.name),
        text: answer.text.slice(0, 80),
      });
      // (each text in two pieces, cut part-way; each call's arguments too, its id and name in its first piece only)
      const halves = (whole: string): string[] => [whole.slice(0, whole.length >> 1), whole.slice(whole.length >> 1)];
      for (const half of halves(answer.reasoning)) {
        yield event(piece({ reasoning: half }));
      }
      yield KEEP_ALIVE;
      for (const half of halves(answer.text)) {
        yield event(piece({ content: half }));
      }
      for (const [i, call] of answer.calls.entries()) {
        const [first, rest] = halves(JSON.stringify(call.args));
        yield event(
          piece({
            tool_calls: [{ index: i, id: ids[i], type: "function", function: { name: call.name, arguments: first } }],
          }),
        );
        yield event(piece({ tool_calls: [{ index: i, function: { arguments: rest } }] }));
      }
      const finish = answer.calls.length > 0 ? "tool_calls" : "stop";
      yield event(piece({}, { finish_reason: finish, native_finish_reason: finish }));
      yield event({
        ...piece({}, { finish_reason: finish }),
        usage: {
          prompt_tokens: tokens(sent),
          completion_tokens: tokens(answer.reasoning.length + answer.text.length),
          total_tokens: tokens(sent) + tokens(answer.reasoning.length + answer.text.length),
          completion_tokens_details: { reasoning_tokens: tokens(answer.reasoning.length) },
          prompt_tokens_details: { cached_tokens: 0 },
          cost: 0,
        },
      });
      yield "data: [DONE]\n\n";
    })(),
    () => {
      if (late && !given) {
        log({ wire: "openrouter", part, gone: true });
      }
    },
  );
}

/** Anthropic's Messages API, streamed as server-sent events. */
async function claude(request: Request): Promise<Response> {
  const body: unknown = await request.json();
  const seen = seenClaude(body);
  const part = partOf(seen, true);
  switches.asked[part] = (switches.asked[part] ?? 0) + 1;
  const requestId = `req_standin_${Date.now()}`;
  const sw = switched(part);
  if (sw !== null && "fail" in sw && sw.as !== undefined) {
    log({ wire: "claude", part, failedAs: sw.as });
    if (sw.as === "drop") {
      return dropped();
    }
    const start = `event: message_start\ndata: ${JSON.stringify({
      type: "message_start",
      message: {
        id: `msg_standin_${Date.now()}`,
        type: "message",
        role: "assistant",
        model: text(at(body, "model")),
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    })}\n\n`;
    const overloaded = `event: error\ndata: ${JSON.stringify({
      type: "error",
      error: { type: "overloaded_error", message: "stand-in: Overloaded" },
    })}\n\n`;
    let sent = false;
    return new Response(
      new ReadableStream({
        pull(controller) {
          if (!sent) {
            sent = true;
            controller.enqueue(new TextEncoder().encode(sw.as === "midstream" ? start + overloaded : start));
          } else if (sw.as === "midstream") {
            controller.close();
          } else {
            controller.error(new Error("stand-in: the stream's connection dropped"));
          }
        },
      }),
      { headers: { "content-type": "text/event-stream", "request-id": requestId } },
    );
  }
  if (sw !== null && "fail" in sw) {
    log({ wire: "claude", part, failed: sw.fail });
    return Response.json(
      {
        type: "error",
        error: { type: sw.fail >= 500 ? "api_error" : "invalid_request_error", message: "stand-in failure" },
      },
      {
        status: sw.fail,
        headers: {
          "request-id": requestId,
          // (a busy answer's own wait, read in place of a rung of the driver's ladder)
          ...(sw.retryAfterMs === undefined ? {} : { "retry-after-ms": String(sw.retryAfterMs) }),
        },
      },
    );
  }
  const refused = sw !== null;
  // (a part told to answer slowly waits on this route too. Logged as on the other: `slow` as it arrives, then `late`
  // with its answer or `gone` where the caller left first)
  const slow = refused ? undefined : switches.slow[part];
  if (slow !== undefined) {
    slow.times -= 1;
    if (slow.times <= 0) {
      delete switches.slow[part];
    }
    log({ wire: "claude", part, slow: slow.seconds });
    const letGo = released;
    for (let waited = 0; waited < slow.seconds * 1000 && !request.signal.aborted && released === letGo; waited += 20) {
      await Bun.sleep(20);
    }
    if (request.signal.aborted) {
      log({ wire: "claude", part, gone: true });
      return dropped();
    }
  }
  const { answer, ids } = refused ? { answer: { reasoning: "", text: "", calls: [] }, ids: [] } : answerFor(part, seen);
  log({
    wire: "claude",
    part,
    ...(refused ? { refused: true } : {}),
    ...(slow === undefined ? {} : { late: true }),
    calls: answer.calls.map((one) => one.name),
  });
  const events: [string, unknown][] = [];
  const prefix = JSON.stringify(at(body, "tools") ?? []).includes(CLAUDE_CODE) ? CLAUDE_CODE : "";
  const inTokens = tokens(JSON.stringify(body).length);
  events.push([
    "message_start",
    {
      type: "message_start",
      message: {
        id: `msg_standin_${Date.now()}`,
        type: "message",
        role: "assistant",
        model: text(at(body, "model")),
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: inTokens, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      },
    },
  ]);
  let index = 0;
  if (!refused) {
    events.push([
      "content_block_start",
      { type: "content_block_start", index, content_block: { type: "thinking", thinking: "", signature: "" } },
    ]);
    events.push([
      "content_block_delta",
      { type: "content_block_delta", index, delta: { type: "thinking_delta", thinking: answer.reasoning } },
    ]);
    events.push([
      "content_block_delta",
      { type: "content_block_delta", index, delta: { type: "signature_delta", signature: "standin-signature" } },
    ]);
    events.push(["content_block_stop", { type: "content_block_stop", index }]);
    index += 1;
    if (answer.text !== "") {
      events.push([
        "content_block_start",
        { type: "content_block_start", index, content_block: { type: "text", text: "" } },
      ]);
      events.push([
        "content_block_delta",
        { type: "content_block_delta", index, delta: { type: "text_delta", text: answer.text } },
      ]);
      events.push(["content_block_stop", { type: "content_block_stop", index }]);
      index += 1;
    }
    answer.calls.forEach((call, i) => {
      events.push([
        "content_block_start",
        {
          type: "content_block_start",
          index,
          content_block: { type: "tool_use", id: `toolu_${ids[i]}`, name: `${prefix}${call.name}`, input: {} },
        },
      ]);
      events.push([
        "content_block_delta",
        {
          type: "content_block_delta",
          index,
          delta: { type: "input_json_delta", partial_json: JSON.stringify(call.args) },
        },
      ]);
      events.push(["content_block_stop", { type: "content_block_stop", index }]);
      index += 1;
    });
  }
  events.push([
    "message_delta",
    {
      type: "message_delta",
      delta: {
        stop_reason: refused ? "refusal" : answer.calls.length > 0 ? "tool_use" : "end_turn",
        stop_sequence: null,
        ...(refused
          ? {
              stop_details: {
                type: "refusal",
                category: "cyber",
                explanation: "stand-in refusal of the speaker's request",
              },
            }
          : {}),
      },
      usage: { output_tokens: tokens(answer.reasoning.length + answer.text.length + 1) },
    },
  ]);
  events.push(["message_stop", { type: "message_stop" }]);
  const stream = events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");
  return new Response(stream, {
    headers: { "content-type": "text/event-stream", "request-id": requestId, "cache-control": "no-cache" },
  });
}

/** A deterministic unit vector of `size` from a text (a seeded generator over its hash). */
function vectorOf(input: string, size: number): number[] {
  let seed = createHash("sha256").update(input).digest().readUInt32LE(0);
  const next = (): number => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5;
  };
  const raw = Array.from({ length: size }, next);
  const norm = Math.hypot(...raw) || 1;
  return raw.map((one) => one / norm);
}

/** Ollama's `/api/embed`: Qwen3-Embedding 0.6B's size, 1,024. */
async function embed(request: Request): Promise<Response> {
  const body: unknown = await request.json();
  const input = at(body, "input");
  const texts = Array.isArray(input) ? input.map(text) : [text(input)];
  switches.asked.embedder = (switches.asked.embedder ?? 0) + 1;
  return Response.json({
    model: text(at(body, "model")),
    embeddings: texts.map((one) => vectorOf(one, 1024)),
    prompt_eval_count: texts.reduce((sum, one) => sum + tokens(one.length), 0),
  });
}

/** The state reader's `/read`: each part named, a vector at the curator's block of layers (`18-22`); a part whose
 * spans are asked for (`each_span`, `last_spans`), each 256 bytes of its ranges as a span, a vector of its bytes. */
async function read(request: Request): Promise<Response> {
  const body: unknown = await request.json();
  const whole = text(at(body, "text"));
  const bytes = Buffer.from(whole, "utf8");
  switches.asked["state reader"] = (switches.asked["state reader"] ?? 0) + 1;
  const b64 = (values: readonly number[]): string => Buffer.from(Float32Array.from(values).buffer).toString("base64");
  const parts = list(at(body, "parts")).map((one) => {
    const name = text(at(one, "name"));
    const asked = at(one, "each_span");
    const last = at(one, "last_spans");
    const spans = list(at(one, "ranges")).flatMap((range) => {
      const [a, b] = list(range).map(Number);
      const out: { bytes: [number, number]; tokens: number; blocks: Record<string, string> }[] = [];
      for (let from = a ?? 0; from < (b ?? 0); from += 256) {
        const to = Math.min(b ?? 0, from + 256);
        out.push({
          bytes: [from, to],
          tokens: tokens(to - from),
          blocks: { "18-22": b64(vectorOf(bytes.subarray(from, to).toString("utf8"), 256)) },
        });
      }
      return out;
    });
    return {
      name,
      tokens: tokens(whole.length),
      spans: spans.length,
      blocks: { "18-22": b64(vectorOf(`${name}:${whole}`, 256)) },
      ...(Array.isArray(asked) ? { each_span: typeof last === "number" ? spans.slice(-last) : spans } : {}),
    };
  });
  return Response.json({ model: "standin-reader", tokens: tokens(whole.length), parts });
}

/** How many times the rehearsal has said to let the slow answers out go (`release`). */
let released = 0;

/** The speaker's answer, its wait given the switch's timeout while the switch lasts (`speakerTimeout`). */
function timedWait(answer: Answer): Answer {
  const timed = switches.speakerTimeout;
  if (timed === null || !answer.calls.some((call) => call.name === "wait")) {
    return answer;
  }
  return {
    ...answer,
    calls: answer.calls.map((call) => (call.name === "wait" ? { ...call, args: { timeout: timed.seconds } } : call)),
  };
}

/** The switches: reset, slow, release, fail, refuse, the dreamer's acts, clear. */
async function control(request: Request): Promise<Response> {
  if (request.method === "POST") {
    const body: unknown = await request.json();
    if (at(body, "reset") === true) {
      switches = fresh();
    }
    if (at(body, "release") === true) {
      released += 1;
    }
    if (at(body, "clear") === true) {
      switches.slow = {};
      switches.cutFirst = false;
      switches.fail = null;
      switches.refuse = [];
      switches.speakerTimeout = null;
    }
    const timeout = at(body, "speaker_timeout");
    if (typeof timeout === "number") {
      switches.speakerTimeout = { seconds: timeout };
    }
    const slow = at(body, "slow");
    if (typeof slow === "number") {
      const part = PARTS.find((one) => one === at(body, "part")) ?? "thinker";
      const times = at(body, "times");
      switches.slow[part] = { seconds: slow, times: typeof times === "number" ? times : 1 };
    }
    if (at(body, "dreamer") === "act" || at(body, "dreamer") === "rest") {
      switches.dreamerActs = at(body, "dreamer") === "act";
      const upTo = at(body, "up_to");
      switches.dreamerUpTo = typeof upTo === "number" ? upTo : DREAMER_STAGES;
    }
    const answers = at(body, "dreamer_answers");
    if (Array.isArray(answers)) {
      switches.dreamerAnswers = answers.flatMap((one) => DREAMER_ANSWERS.filter((name) => name === one));
    }
    const cutter = at(body, "cutter");
    if (cutter === "first" || cutter === "latest") {
      switches.cutFirst = cutter === "first";
    }
    const fail = at(body, "fail");
    if (fail !== undefined) {
      const part = PARTS.find((one) => one === at(fail, "part"));
      if (part === undefined) {
        return Response.json({ error: `not a part: ${JSON.stringify(at(fail, "part"))}` }, { status: 400 });
      }
      const status = at(fail, "status");
      const times = at(fail, "times");
      const as = FAIL_AS.find((one) => one === at(fail, "as"));
      const retryAfterMs = at(fail, "retry_after_ms");
      switches.fail = {
        part,
        status: typeof status === "number" ? status : 500,
        times: typeof times === "number" ? times : 1,
        ...(as === undefined ? {} : { as }),
        ...(typeof retryAfterMs === "number" ? { retryAfterMs } : {}),
      };
    }
    const refuse = at(body, "refuse");
    if (refuse !== undefined) {
      const part = PARTS.find((one) => one === refuse);
      if (part === undefined) {
        return Response.json({ error: `not a part: ${JSON.stringify(refuse)}` }, { status: 400 });
      }
      switches.refuse.push(part);
    }
    log({ control: body });
  }
  return Response.json(switches);
}

const server = Bun.serve({
  port: PORT,
  hostname: "127.0.0.1",
  idleTimeout: 255,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    try {
      if (path.endsWith("/chat/completions")) {
        return await openRouter(request);
      }
      if (path === "/v1/messages") {
        return await claude(request);
      }
      if (path === "/api/embed") {
        return await embed(request);
      }
      if (path === "/read") {
        return await read(request);
      }
      // (asked by a run before it starts: the state reader up and well, the embedder holding its model)
      if (path === "/health") {
        return Response.json({
          ok: true,
          model: "standin-reader",
          window: 32_768,
          span: 32,
          blocks: ["18-22"],
          dim: 256,
        });
      }
      if (path === "/api/tags") {
        return Response.json({ models: [{ name: "qwen3-embedding:0.6b", model: "qwen3-embedding:0.6b" }] });
      }
      if (path === "/control") {
        return await control(request);
      }
    } catch (error) {
      log({ path, error: String(error) });
      return Response.json({ error: String(error) }, { status: 500 });
    }
    log({ path, unknown: true });
    return new Response("not found", { status: 404 });
  },
});
console.log(`stand-in providers at http://127.0.0.1:${server.port}`);

// (`--starter PID`: it ends once that process, its parent, is gone, so a console's own stand-in never outlives the
// console however it ended)
const starter = Number(option("--starter") ?? "");
if (Number.isInteger(starter) && starter > 0) {
  setInterval(() => {
    if (process.ppid !== starter) {
      process.exit(0);
    }
  }, 1000);
}
