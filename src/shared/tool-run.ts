/**
 * What running a tool gives back, and the few names the thinker's tools and its memory looks share.
 */

import type { ToolCall } from "./model.ts";

/** What a call to a side's ordinary tools gave, as a source: a file it read, by its path; any other call's result,
 * by its tool and arguments (`tools/results.ts`). */
export type Source =
  | Readonly<{ kind: "file"; path: string }>
  | Readonly<{ kind: "result"; tool: string; arguments: Readonly<Record<string, unknown>> }>;

/**
 * A side's ordinary tools, run in its container. What a tool said is given back as it said it, a refusal of its own
 * included (`refused`: a file not there, a path it will not take), for the side to read like any result; `brought`,
 * the source it read and when (seconds), where it read one. It rejects only where our own code could not run the
 * call with the container's child gone: a real failure, and the side's loop ends on it.
 */
export type Tools = (
  call: ToolCall,
  stop: AbortSignal,
) => Promise<{ text: string; brought?: Readonly<{ source: Source; at: number }>; refused?: true }>;

/** A cue: the optional `cue` field each of the thinker's tools but `dismiss` is offered with, filled in on one call
 * (`call`, its id; `tool`, its name), as the thinker wrote it. The tool never has it. */
export type Cue = Readonly<{ call: string; tool: string; cue: string }>;

/** Whether a tool's `cue` is offered and looked up: every tool's but `dismiss`, which is to stay quick and cheap. */
export const takesCue = (tool: string): boolean => tool !== "dismiss";

/**
 * How one memory came into a view, for the run's log. `memory`: its id
 * in the store; `id`: the id the view shows it by. `level`: how it is shown, or only listed at the view's close.
 * `how`: found as a root, walked to from one (`steps` away, by `road`), the recent history's, held from the last view
 * (nothing found it this time), or drawn at its summary beside a memory placed (not ranked). `lastView`: the view
 * before showed it. `score` and `rank`: its final score and its place among the memories ranked (null: not ranked).
 * `from` (a root's and a walked one's): every root list a walk that brought it started from, and the walk it is
 * counted by: what it started at and the links it crossed from there, in order.
 */
export type MemoryCame = Readonly<{
  memory: string;
  id: string | null;
  level: "whole" | "summary" | "gist" | "listed";
  how: "root" | "walked" | "recent history" | "held from the last view" | "beside a placed memory";
  steps: number | null;
  road: string | null;
  lastView: boolean;
  score: number | null;
  rank: number | null;
  from?: Readonly<{
    looks: readonly string[];
    start: Readonly<{ is: "entry" | "memory"; id: string }>;
    via: readonly string[];
  }>;
}>;
