/**
 * The state reader: a model behind an address reads one whole text, a request the thinker was sent or was about to
 * be, and gives back its own inner state over named parts of it, as vectors from its middle layers. They are what the
 * curator matches the thinker's state by. The service is `tools/state-reader/`. Its address comes from the
 * environment (`HARNESS_STATE_URL`), and a run does not start without one that answers.
 *
 *     POST /read {"text", "parts": [{"name", "ranges": [[start, end], ...], "share", "each_span"?, "last_spans"?}],
 *                 "cold"?: {"at", "tokens"}}
 *       -> {"model", "tokens", "parts": [{"name", "tokens", "spans", "blocks": {"8-12": base64 | null, ...},
 *              "each_span"?: [{"bytes": [start, end], "tokens", "blocks": {"18-22": base64}}]}]}
 *     GET /health -> {"ok", "model", ...}
 *
 * Ranges are of the text's UTF-8 bytes. A part's vector is over the whole of it; its spans, 64 tokens each, may be
 * asked for one by one.
 */
import { createHash } from "node:crypto";
import type { ModelMessage } from "../shared/request.ts";
import { type Heard, ridden, type Used, usedLocally } from "./driver.ts";

/** The block of layers the state is matched at. */
export const STATE_LAYERS = "18-22";
/** Seconds one read may take. (Most take up to a minute.) */
const TIMEOUT_S = 900;

type Answer = Readonly<{
  model: string;
  tokens?: number;
  left_out?: Readonly<{ tokens: number; bytes: number }>;
  parts: readonly Readonly<{
    name: string;
    tokens: number;
    blocks: Readonly<Record<string, string | null>>;
    each_span?: readonly Readonly<{
      bytes: readonly [number, number];
      tokens: number;
      blocks: Record<string, string>;
    }>[];
  }>[];
}>;

/**
 * One span of a part: a byte range of the part's own text (end excluded), how many of its tokens are the part's, and
 * its vector at `STATE_LAYERS`.
 */
export type Span = Readonly<{ start: number; end: number; tokens: number; vector: Float32Array }>;

/**
 * The parts whose spans a read can ask for: the thinker's own prose, its prose before that (`lead`), and the text as
 * it had it, results and all (`context`).
 */
type SpanPart = "prose" | "lead" | "context";

/** What a read asks beyond the parts' vectors: each part's spans (all, or its last so many), and a cold read. */
export type ReadAsk = Readonly<{
  spans?: Readonly<Partial<Record<SpanPart, "all" | number>>>;
  /** only the `tokens` tokens before byte `at` are read, as if nothing came before them */
  cold?: Readonly<{ at: number; tokens: number }>;
}>;

/**
 * A read: the reading model, and of each part its tokens, a hash of its text and its vector a block of layers (null:
 * no span was mostly the part). The hash is of the whole part, even where the text was longer than the reader's
 * window and only its end was read; `leftOut` then says how much of the text's start was not read.
 */
export type StateRead = Readonly<{
  model: string;
  leftOut?: Readonly<{ tokens: number; bytes: number }>;
  parts: readonly Readonly<{
    name: string;
    tokens: number;
    textHash: string;
    blocks: readonly Readonly<{ block: string; vector: Float32Array | null }>[];
    /** its own text and its spans in order, where they were asked for */
    own?: Readonly<{ text: string; spans: readonly Span[] }>;
  }>[];
}>;

export type StateReader = Readonly<{
  /** one read */
  read: (text: StateText, stop: AbortSignal, ask?: ReadAsk) => Promise<StateRead>;
}>;

/** Seconds the state reader is given to answer before a run starts. */
const HEALTH_S = 10;

/** What to do about one that is missing or does not answer. */
const STATE_HOW = "set HARNESS_STATE_URL to a state reader that answers (the service: tools/state-reader/README.md)";

/** Why a run may not start for want of a state reader, in one line; null: one is set and answers. */
export async function stateReaderFault(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<string | null> {
  const url = (env["HARNESS_STATE_URL"] ?? "").trim().replace(/\/+$/, "");
  if (url === "") {
    return `a live run with memory needs a state reader, and none is set: ${STATE_HOW}`;
  }
  let why: string | null;
  try {
    const reply = await fetch(`${url}/health`, { signal: AbortSignal.timeout(HEALTH_S * 1000) });
    if (!reply.ok) {
      throw new Error(`HTTP Error ${reply.status}`);
    }
    const said = (await reply.json()) as { ok?: unknown }; // cast: read for one field
    why = said.ok === true ? null : "answered /health, but not ok";
  } catch (error) {
    why =
      error instanceof Error && error.name === "TimeoutError"
        ? `did not answer /health within ${HEALTH_S} seconds`
        : "could not be reached, or did not answer /health as one";
  }
  return why === null
    ? null
    : `the state reader set ${why}: a live run with memory needs one that answers; ${STATE_HOW}`;
}

/** The reader at the environment's address, or null where none is set; `heard` is told of each read answered. */
export function stateReaderFromEnv(heard?: Heard): StateReader | null {
  const url = (process.env["HARNESS_STATE_URL"] ?? "").replace(/\/+$/, "");
  return url === "" ? null : stateReaderAt(url, heard);
}

function stateReaderAt(url: string, heard?: Heard): StateReader {
  // one read at a time, each timed from when it is sent: the service reads one text at a time, and reads that queued
  // there would time out while they waited
  let before: Promise<unknown> = Promise.resolve();
  const read = (made: StateText, stop: AbortSignal, ask: ReadAsk = {}): Promise<StateRead> => {
    const sent = before.then(() => sendRead(made, stop, ask));
    before = sent.catch(() => undefined);
    return sent;
  };
  const sendRead = (made: StateText, stop: AbortSignal, ask: ReadAsk): Promise<StateRead> =>
    ridden(() => readOnce(made, stop, ask), { stop, model: "state reader", ...(heard === undefined ? {} : { heard }) });
  const readOnce = async (
    made: StateText,
    stop: AbortSignal,
    ask: ReadAsk,
  ): Promise<{ answer: StateRead; line: { used: Used; startedAt: number; seconds: number } }> => {
    const began = Date.now();
    const reply = await fetch(`${url}/read`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: made.text,
        parts: [
          { name: "prose", ranges: made.prose, share: 0.75, ...spansAsked(ask.spans?.prose) },
          { name: "calls", ranges: made.calls, share: 0.5 },
          ...(ask.spans?.lead === undefined || (made.lead ?? []).length === 0
            ? []
            : [{ name: "lead", ranges: made.lead, share: 0.75, ...spansAsked(ask.spans.lead) }]),
          ...(ask.spans?.context === undefined
            ? []
            : [{ name: "context", ranges: contextOf(made), share: 0.75, ...spansAsked(ask.spans.context) }]),
        ],
        ...(ask.cold === undefined ? {} : { cold: ask.cold }),
      }),
      signal: AbortSignal.any([stop, AbortSignal.timeout(TIMEOUT_S * 1000)]),
    });
    if (!reply.ok) {
      throw Object.assign(
        new Error(`HTTP Error ${reply.status}: ${reply.statusText} ${(await reply.text()).slice(0, 200)}`),
        { status: reply.status },
      );
    }
    const answer = (await reply.json()) as Answer; // cast: the reader's reply, as it answers
    // (the whole text's tokens, where it says)
    const tokens = answer.tokens ?? answer.parts.reduce((sum, part) => sum + part.tokens, 0);
    const line = {
      used: usedLocally(answer.model, tokens),
      startedAt: began / 1000,
      seconds: (Date.now() - began) / 1000,
    };
    const ranges = new Map<string, StateText["prose"]>([
      ["prose", made.prose],
      ["calls", made.calls],
      ["lead", made.lead ?? []],
      ["context", contextOf(made)],
    ]);
    const reading: StateRead = {
      model: answer.model,
      ...(answer.left_out === undefined ? {} : { leftOut: answer.left_out }),
      parts: answer.parts.map((part) => {
        const own = ranges.get(part.name) ?? [];
        const text = partText(made.text, own);
        // (each span as a stretch of the part's own text; one that falls wholly between its ranges is left out)
        const spans = (part.each_span ?? []).flatMap((span): Span[] => {
          const vector = span.blocks[STATE_LAYERS];
          const [start, end] = within(own, span.bytes);
          return vector === undefined || end <= start
            ? []
            : [{ start, end, tokens: span.tokens, vector: decodeVector(vector) }];
        });
        return {
          name: part.name,
          tokens: part.tokens,
          textHash: createHash("sha256").update(text).digest("hex"),
          blocks: Object.entries(part.blocks).map(([block, vector]) => ({
            block,
            vector: vector === null ? null : decodeVector(vector),
          })),
          ...(part.each_span === undefined ? {} : { own: { text, spans } }),
        };
      }),
    };
    return { answer: reading, line };
  };
  return { read };
}

/** The `context` part's ranges: as given, else the whole text as one range. */
const contextOf = (made: StateText): StateText["prose"] => made.context ?? [[0, Buffer.byteLength(made.text, "utf8")]];

/** A part's spans as the service is asked for them (none: not asked). */
const spansAsked = (wanted: "all" | number | undefined) =>
  wanted === undefined
    ? {}
    : { each_span: [STATE_LAYERS], ...(wanted === "all" ? {} : { last_spans: Math.max(1, Math.ceil(wanted)) }) };

/**
 * A byte range of the whole text as the same stretch of the part's own text (`partText`), clipped to the part's
 * ranges.
 */
function within(ranges: StateText["prose"], [a, b]: readonly [number, number]): [number, number] {
  let at = 0;
  let start: number | null = null;
  let end = 0;
  for (const [from, to] of ranges) {
    if (to > a && from < b) {
      start ??= at + Math.max(a, from) - from;
      end = at + Math.min(b, to) - from;
    }
    at += to - from + 2; // (the blank line between)
  }
  return [start ?? 0, end];
}

/** A part's text: its ranges' bytes, a blank line between. */
export function partText(text: string, ranges: StateText["prose"]): string {
  const bytes = Buffer.from(text, "utf8");
  return ranges.map(([start, end]) => bytes.subarray(start, end).toString("utf8")).join("\n\n");
}

/** A block's vector as the service sends it: little-endian float32, base64. */
function decodeVector(base64: string): Float32Array {
  const bytes = Buffer.from(base64, "base64");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(Math.floor(bytes.byteLength / 4));
  for (let i = 0; i < out.length; i++) {
    out[i] = view.getFloat32(i * 4, true);
  }
  return out;
}

/**
 * The text read, and where its parts sit in it (byte ranges, the end excluded): `prose` and `calls`, the thinker's
 * since the last pause; `lead`, its prose before them, where a read asks for it.
 */
export type StateText = Readonly<{
  text: string;
  prose: readonly (readonly [number, number])[];
  calls: readonly (readonly [number, number])[];
  lead?: readonly (readonly [number, number])[];
  /** the `context` part, where a read asks for its spans (none: the whole text) */
  context?: readonly (readonly [number, number])[];
  /**
   * where the thinker's work since the last pause begins, with what came to it (results, a message) after its reply
   * before
   */
  own?: number;
}>;

/**
 * A request as one text: each message's reasoning, its content and its calls (one a line), the messages joined by a
 * blank line. `inHand`: which of the thinker's messages are its work since the last pause, whose prose and calls are
 * the two parts. `o.lead`: its prose before those is a part too.
 */
export function stateText(
  messages: readonly ModelMessage[],
  inHand: (at: number) => boolean,
  o: Readonly<{ lead?: boolean }> = {},
): StateText {
  let text = "";
  let bytes = 0;
  const put = (piece: string): [number, number] => {
    const start = bytes;
    text += piece;
    bytes += Buffer.byteLength(piece, "utf8");
    return [start, bytes];
  };
  const prose: [number, number][] = [];
  const calls: [number, number][] = [];
  const lead: [number, number][] = [];
  let own: number | null = null;
  // (the first message after the last reply not in hand)
  let afterReply: number | null = null;
  let replied = false;
  for (const [i, message] of messages.entries()) {
    const reasoning = message.role === "assistant" ? (message.reasoning ?? "") : "";
    const made =
      message.role === "assistant"
        ? message.calls.map((call) => JSON.stringify({ name: call.name, arguments: call.args }))
        : [];
    if (reasoning === "" && message.content === "" && made.length === 0) {
      continue;
    }
    if (text !== "") {
      put("\n\n");
    }
    const mine = message.role === "assistant" && inHand(i);
    const starts = bytes;
    if (own === null) {
      if (mine) {
        own = afterReply ?? starts;
      } else if (message.role === "assistant") {
        replied = true;
        afterReply = null;
      } else if (replied) {
        afterReply ??= starts;
      }
    }
    const leading = o.lead === true && message.role === "assistant" && !mine && prose.length === 0;
    let before = false;
    for (const piece of [reasoning, message.content]) {
      if (piece === "") {
        continue;
      }
      if (before) {
        put("\n\n");
      }
      const at = put(piece);
      if (mine) {
        prose.push(at);
      } else if (leading) {
        lead.push(at);
      }
      before = true;
    }
    if (made.length > 0) {
      if (before) {
        put("\n");
      }
      const at = put(made.join("\n"));
      if (mine) {
        calls.push(at);
      }
    }
  }
  return {
    text,
    prose,
    calls,
    ...(o.lead === true ? { lead } : {}),
    own: own ?? bytes,
  };
}
