/**
 * What the background work and its steps exchange: a source the thinker met, what its first look kept, and the steps
 * the work runs (learning, the summary, the dreamer). Plain types, here rather than in `work/` because learning and the
 * dreamer build those steps and read what a first look kept, and a part rarely imports another.
 */

import type { ToolCall } from "./model.ts";
import type { Source } from "./tool-run.ts";

/**
 * A source the thinker met for the first time, and the block it met it in; with what it saw: the call that brought it
 * as the thinker made it (none: a message shown whole as it arrived), what came back (`text`), the element it was shown
 * where it was one (`shown`: a message, as the thinker had it), and when it came (`at`, seconds).
 */
export type Met = Readonly<{
  source: Source | Said;
  block: number;
  call?: ToolCall;
  text: string;
  shown?: string;
  at: number;
}>;

/** A message as a source: by its own id. */
export type Said = Readonly<{ kind: "message"; id: string }>;

/**
 * What a source's first look kept, held until the block that met it is learned, which writes it. `kept` null: not read
 * (the source has a memory already, or nothing came back).
 */
export type FirstLook = Readonly<Met & { kept: FirstLookKept | null }>;

/** What a first look kept, once checked: its lines, in the order made, and the source's description. */
export type FirstLookKept = Readonly<{ lines: readonly Line[]; description: Description | null }>;

/**
 * One line: its kind (the tool it was called with, or put right as: `know`, `doubt`, `jotted`), its key, and its fields
 * as the call gave them (`text`, `rests_on`, `about`, and the kind's own), read back from the view's escaping.
 */
export type Line = Readonly<{ kind: string; key: string; fields: Readonly<Record<string, unknown>> }>;

/** What the source is and what later work it would be good for, and what identifies it, as names and values. */
export type Description = Readonly<{
  whatItIs: string;
  goodFor: string;
  identifiedBy: Readonly<Record<string, string>>;
}>;
