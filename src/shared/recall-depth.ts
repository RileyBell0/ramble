/**
 * How much a `recall` brings back, by the word the thinker gives. The room each word stands for, in tokens, is the
 * code's alone: nothing a model reads names it, since a thinker told the cost weighs its context instead of what it
 * wants to know. The first-ranked memories, shown whole, are often 300 to 2,000 tokens each, so `brief` has room for one
 * or more and `normal` for several.
 */
export const RECALL_DEPTH = {
  brief: 2_000,
  normal: 4_000,
  high: 6_000,
  "extra high": 10_000,
  extreme: 20_000,
} as const;

type RecallDepth = keyof typeof RECALL_DEPTH;

/** The depth of a `recall` that names none. */
const RECALL_DEPTH_DEFAULT: RecallDepth = "normal";

/** The depth of the look a tool call's `cue` brings: it has no setting of its own. */
export const CUE_DEPTH: RecallDepth = "brief";

/** The depth a call names, where it is one of the words; else the default. */
export function depthOf(given: unknown): RecallDepth {
  return typeof given === "string" && Object.hasOwn(RECALL_DEPTH, given)
    ? (given as RecallDepth) // cast: the line above found it among the table's own keys
    : RECALL_DEPTH_DEFAULT;
}
