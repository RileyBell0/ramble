/** Every change the dreamer can make to the store, by name. A tool proposes one or several (`pending.ts`). */

import type { LookWriter, Touched } from "../writer.ts";
import { changeEntry, gistEntries, replaceEntries } from "./entries.ts";
import { linkMemories, type Tie, tieEntries, unlinkMemories, untieEntries } from "./links.ts";
import { deleteMemory, makeMemory, renameMemory } from "./memories.ts";
import { mergeMemories } from "./merge.ts";
import { forgetIn, putIn, takeOut } from "./places.ts";

const CHANGES = {
  makeMemory,
  mergeMemories,
  renameMemory,
  deleteMemory,
  linkMemories,
  unlinkMemories,
  putIn,
  takeOut,
  forgetIn,
  changeEntry,
  replaceEntries,
  gistEntries,
  tieEntries,
  untieEntries,
} as const;

type Changes = typeof CHANGES;

/** A change, named, with what it is given. */
export type Change = { [K in keyof Changes]: Readonly<{ name: K; o: Parameters<Changes[K]>[1] }> }[keyof Changes];
export type ChangeOf<K extends keyof Changes> = Extract<Change, { name: K }>;

/** What a change found: the store as it would have made it (and, of two entries, the tie there); null: it was made. */
export type Found = Readonly<{ already: true; tie?: Tie }> | null;

/** A change made in the store, as of when it was asked for. -> what it found, and what it touched. Throws `Refused`
 * where the store cannot take it. */
export function make(w: LookWriter, change: Change, at: number): { found: Found; touched: Touched } {
  const run = CHANGES[change.name] as (w: LookWriter, o: Change["o"]) => Found | undefined; // cast: its own, as `Change` pairs them
  return w.making(at, () => w.tx(() => run(w, change.o) ?? null));
}
