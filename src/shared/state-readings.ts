/**
 * The state readings: a reading is a weighted mean of a part's 64-token spans (`driver/state-reader.ts`) around a point,
 * counted in the part's own tokens. What is stored and what is asked with:
 *
 * - each region keeps its smell (its blocks' own text, `learning/readings.ts`);
 * - each learning with a point keeps a NARROW reading (a few spans ending at the point: the frame of mind there, a
 *   summing-up its own signal), a WIDE one (a bell over the spans around it: the kind of work) and a FAR one reaching
 *   a few thousand tokens back (what led up to it; `storedFar`, a setting the scenario runs compare);
 * - the curator asks with a NEAR reading (a short half-bell back from now: reaching further back across a change of
 *   work falls to chance, and where the work changed cannot be known here, so the read is
 *   kept short); a FAR one (a few thousand tokens back: a shared recent history) is read with it, and not used in
 *   choosing;
 * - both sides read the thinker's context as it had it, results and all (`asking`): a block's own stretch, its results
 *   with it, at its close, so a learning's point may sit anywhere in it, and the request at now, so stored and asked readings are made of the
 *   same kind of text.
 *
 * Every width and shape is a setting (`SMELLS`), so other values can be tried; the run uses the defaults.
 */

import type { ReadAsk, Span, StateRead, StateReader, StateText } from "../driver/state-reader.ts";
import { partText, STATE_LAYERS } from "../driver/state-reader.ts";

/**
 * A reading's shape, in tokens of the part: `flat`, a window from `back` before the point to `ahead` after it, kept its
 * width where an end of what was read cuts it; `bell`, Gaussian weights with `back` and `ahead` the spread each side (0:
 * nothing that side), and where `edge` is set a side cut short by an end gives the other side reach, up to a spread of
 * `edge` where it is cut off whole (at an ending).
 */
type Shape = Readonly<{ shape: "flat" | "bell"; back: number; ahead: number; edge?: number }>;

export type SmellSettings = Readonly<{
  /** a learning's narrow reading: tokens ending at its point (about 64 to 256) */
  narrow: Shape;
  /** a learning's wide reading: a bell over the region's spans around its point */
  wide: Shape;
  /** a learning's far reading, back from its point into what came before the region, and a region's at its middle:
   * stored, since it cannot be made later, and not used in choosing */
  storedFar: Readonly<{ on: boolean; shape: Shape }>;
  /** the near asking reading, back from now */
  near: Shape;
  /** the far asking reading, back from now */
  far: Shape;
  /** how a smell's spans are read: `continuous`, in the read as the run makes it (each built on the one before, the
   * whole chat before it), or `cold`, a fresh read of only `coldTokens` before the block's prose (or before now): with a
   * very long shared text before them (64,000 tokens, say), continuous readings can find that text and not the work */
  read: Readonly<{ mode: "continuous" | "cold"; coldTokens: number }>;
  /** what every reading is read over, stored and asked alike: `context`, the thinker's context as it had it, results
   * and all (a block's own stretch, what came before it its lead; the request at now); `prose`, the thinker's own prose
   * alone */
  asking: "context" | "prose";
}>;

/** The defaults, the run's. */
export const SMELLS: SmellSettings = {
  narrow: { shape: "flat", back: 128, ahead: 0 },
  wide: { shape: "bell", back: 256, ahead: 256, edge: 1024 },
  storedFar: { on: true, shape: { shape: "flat", back: 2048, ahead: 0 } },
  near: { shape: "bell", back: 256, ahead: 0 },
  far: { shape: "flat", back: 2048, ahead: 0 },
  read: { mode: "continuous", coldTokens: 4096 },
  asking: "context",
};

/** A span placed on a line of tokens: where it begins (`from`, in the part's tokens; before 0 for what came before
 * the region) and how many of its tokens are the part's. */
export type Placed = Readonly<{ from: number; tokens: number; vector: Float32Array }>;

/** The spans in order, laid end to end from `start` tokens. */
export function placed(spans: readonly Span[], start = 0): Placed[] {
  let at = start;
  return spans.map((span) => {
    const one = { from: at, tokens: span.tokens, vector: span.vector };
    at += span.tokens;
    return one;
  });
}

/** A byte of the part's own text as a place on the spans' line of tokens: within a span, its share of the span's tokens;
 * between two, the next one's start; before the first or past the last, the line's end there. */
export function tokenAt(spans: readonly Span[], line: readonly Placed[], byte: number): number {
  for (const [i, span] of spans.entries()) {
    const at = line[i];
    if (at === undefined) {
      break;
    }
    if (byte < span.start) {
      return at.from;
    }
    if (byte < span.end) {
      return at.from + (at.tokens * (byte - span.start)) / Math.max(1, span.end - span.start);
    }
  }
  const last = line.at(-1);
  return last === undefined ? 0 : last.from + last.tokens;
}

/** The reading at `at` (a place on the line of tokens) of this shape over these spans; null: no span weighs anything. */
export function readingAt(spans: readonly Placed[], at: number, shape: Shape): Float32Array | null {
  return weighedAt(spans, at, shape)?.vector ?? null;
}

/** `readingAt`, and how many tokens it weighs (each span's tokens by its weight against the heaviest's). */
export function weighedAt(
  spans: readonly Placed[],
  at: number,
  shape: Shape,
): { vector: Float32Array; tokens: number } | null {
  const first = spans[0];
  const last = spans.at(-1);
  if (first === undefined || last === undefined) {
    return null;
  }
  const lo = first.from;
  const hi = last.from + last.tokens;
  const weights =
    shape.shape === "flat" ? flatWeights(spans, at, shape, lo, hi) : bellWeights(spans, at, shape, lo, hi);
  const total = weights.reduce((sum, one) => sum + one, 0);
  if (!(total > 0)) {
    return null;
  }
  const out = new Float32Array(first.vector.length);
  for (const [i, span] of spans.entries()) {
    const weight = (weights[i] ?? 0) / total;
    if (weight === 0) {
      continue;
    }
    for (let d = 0; d < out.length; d++) {
      out[d] = (out[d] ?? 0) + (span.vector[d] ?? 0) * weight;
    }
  }
  const most = Math.max(...weights.map((weight, i) => weight / Math.max(1, spans[i]?.tokens ?? 1)));
  const tokens = spans.reduce(
    (sum, span, i) => sum + (most > 0 ? ((weights[i] ?? 0) / Math.max(1, span.tokens) / most) * span.tokens : 0),
    0,
  );
  return { vector: out, tokens: Math.round(tokens) };
}

/** A window's weights: each span's tokens inside it, the window moved inside what was read where an end cuts it. */
function flatWeights(spans: readonly Placed[], at: number, shape: Shape, lo: number, hi: number): number[] {
  const width = shape.back + shape.ahead;
  let from = at - shape.back;
  let to = at + shape.ahead;
  if (from < lo) {
    to = Math.min(hi, to + (lo - from));
    from = lo;
  }
  if (to > hi) {
    from = Math.max(lo, from - (to - hi));
    to = hi;
  }
  if (width <= 0) {
    // (a window of nothing: the span the point is in)
    return spans.map((span) => (at >= span.from && at < span.from + span.tokens ? span.tokens : 0));
  }
  return spans.map((span) => Math.max(0, Math.min(to, span.from + span.tokens) - Math.max(from, span.from)));
}

/** A bell's weights: each span's tokens by a Gaussian of its middle's distance, each side its own spread. */
function bellWeights(spans: readonly Placed[], at: number, shape: Shape, lo: number, hi: number): number[] {
  let back = shape.back;
  let ahead = shape.ahead;
  if (shape.edge !== undefined) {
    // (a side cut short gives the other reach: its share missing of three spreads, toward `edge`)
    const missingAhead = ahead > 0 ? Math.max(0, 1 - (hi - at) / (3 * ahead)) : 0;
    const missingBack = back > 0 ? Math.max(0, 1 - (at - lo) / (3 * back)) : 0;
    [back, ahead] = [
      back + (Math.max(shape.edge, back) - back) * missingAhead,
      ahead + (Math.max(shape.edge, ahead) - ahead) * missingBack,
    ];
  }
  return spans.map((span) => {
    const d = span.from + span.tokens / 2 - at;
    const spread = d < 0 ? back : ahead;
    return spread > 0 ? span.tokens * Math.exp(-(d * d) / (2 * spread * spread)) : 0;
  });
}

/** How far back a shape reaches, in tokens: a window's back, a bell's three spreads (its edge's, where it has one). */
function reachBack(shape: Shape): number {
  return shape.shape === "flat" ? shape.back : 3 * Math.max(shape.back, shape.edge ?? 0);
}

/**
 * The thinker's state: the near reading at now, which the curator asks with, and the far one, at `STATE_LAYERS`, by the reader's model
 * (`<reader>@<layers>`, as the stored sniffs are named); either null where nothing was read for it.
 */
export type StateAsked = Readonly<{ model: string; near: Float32Array | null; far: Float32Array | null }>;

/** A closed block's read: its own spans, the lead's where a far reading is
 * stored, cold where the setting says. Its own: with `asking` "context", its own stretch as the thinker had it, results
 * and all (`StateText.own` to the end), its lead everything before; else its prose, its lead the prose before. */
export function readClose(
  reader: StateReader,
  made: StateText,
  stop: AbortSignal,
  s: SmellSettings = SMELLS,
): Promise<StateRead> {
  const context = s.asking === "context";
  const lead = s.storedFar.on ? { lead: Math.ceil(reachBack(s.storedFar.shape) / 64) + 1 } : {};
  const ask: ReadAsk = {
    spans: context ? { context: "all", ...lead } : { prose: "all", ...lead },
    // (cold: the read begins that many tokens before the block's own, at least the far reading's reach)
    ...(s.read.mode === "cold"
      ? {
          cold: {
            at: context ? ownStart(made) : (made.prose[0]?.[0] ?? made.calls[0]?.[0] ?? 0),
            tokens: Math.max(s.read.coldTokens, s.storedFar.on ? reachBack(s.storedFar.shape) : 0),
          },
        }
      : {}),
  };
  return reader.read(closeSent(made, s), stop, ask);
}

/** Where a closed block's own stretch begins in the text made of its request. */
const ownStart = (made: StateText): number => made.own ?? made.prose[0]?.[0] ?? made.calls[0]?.[0] ?? 0;

/** What a closed block's read is sent: with `asking` "context", its own stretch to the end as the `context` part, and
 * everything before it as the lead where a far reading is stored. */
function closeSent(made: StateText, s: SmellSettings): StateText {
  if (s.asking !== "context") {
    return made;
  }
  const own = ownStart(made);
  const length = Buffer.byteLength(made.text, "utf8");
  return { ...made, context: [[own, length]], ...(s.storedFar.on ? { lead: [[0, own]] } : {}) };
}

/**
 * A closed block's own text as its read gives it back (`StateRead`, the asked part's `own.text`), made here from what
 * the read is sent and so known before the reader answers: a region's learning can begin with it and wait for the reads
 * only at its write.
 */
export function closeText(made: StateText, s: SmellSettings = SMELLS): string {
  const sent = closeSent(made, s);
  return partText(sent.text, s.asking === "context" ? (sent.context ?? []) : sent.prose);
}

/**
 * The readings asked with at now, the end of `made`: the request
 * read, its last spans, enough for the furthest reach; the spans of the whole of it, results and all, or of the
 * thinker's prose alone (`asking`, as the close reads).
 */
export async function readAsking(
  reader: StateReader,
  made: StateText,
  stop: AbortSignal,
  s: SmellSettings = SMELLS,
): Promise<StateAsked | null> {
  const reach = Math.max(reachBack(s.near), reachBack(s.far));
  const part = s.asking === "context" ? "context" : "prose";
  const read = await reader.read(made, stop, {
    spans: part === "context" ? { context: askingSpans(s) } : { prose: askingSpans(s) },
    ...(s.read.mode === "cold"
      ? { cold: { at: Buffer.byteLength(made.text, "utf8"), tokens: Math.max(s.read.coldTokens, reach) } }
      : {}),
  });
  const own = read.parts.find((one) => one.name === part)?.own;
  if (own === undefined || own.spans.length === 0) {
    return null;
  }
  return asking(own.spans, `${read.model}@${STATE_LAYERS}`, s);
}

/** How many spans before a point an asking reading at it reaches back over. */
export const askingSpans = (s: SmellSettings = SMELLS): number =>
  Math.ceil(Math.max(reachBack(s.near), reachBack(s.far)) / 64) + 2;

/** The near and far readings at the end of these spans. */
export function asking(spans: readonly Span[], model: string, s: SmellSettings = SMELLS): StateAsked {
  const line = placed(spans);
  const now = (line.at(-1)?.from ?? 0) + (line.at(-1)?.tokens ?? 0);
  return { model, near: readingAt(line, now, s.near), far: readingAt(line, now, s.far) };
}

/**
 * The near asking reading at the end of each of these spans from the one numbered `first` on, in order: each is what
 * `asking` gives for the spans up to and including that one, so a state along a stretch of work is the state a look
 * taken at that point would have asked with. A span nothing weighs at gives none.
 */
export function nearAlong(
  spans: readonly Pick<Span, "tokens" | "vector">[],
  first: number,
  s: SmellSettings = SMELLS,
): Float32Array[] {
  const line = placed(spans.map((span) => ({ start: 0, end: 0, ...span })));
  const out: Float32Array[] = [];
  for (let k = Math.max(0, first); k < line.length; k++) {
    const last = line[k];
    const near = last === undefined ? null : readingAt(line.slice(0, k + 1), last.from + last.tokens, s.near);
    if (near !== null) {
      out.push(near);
    }
  }
  return out;
}

/**
 * The parts a sniff's far reading and a moment's own readings are stored under (`readings.part`; learning writes
 * them, the curator reads them): a moment's sniff holds one of each kind, a stretch's the far one alone.
 */
export const READING_PARTS = { narrow: "state-narrow", wide: "state-wide", far: "state-far" } as const;
export type ReadingKind = keyof typeof READING_PARTS;
