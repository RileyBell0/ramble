/**
 * The memories a curation chooses among: what the roots and the walks bring, the recent history's, and the last view's
 * that nothing found this time; each with what the ranking reads of it.
 */

import { goneFromStore } from "../store/rules.ts";
import type { Store } from "../store/store.ts";
import {
  memoryVectors,
  type RankRow,
  type RankSettings,
  regionsSinceOf,
  rowsOf,
  scoresOf,
  type Useful,
  writtenOf,
} from "./rank.ts";
import { forgottenIn, lineRegions, type Reads, rows } from "./reads.ts";
import { type Asked, rootLists, stateNearness, visibleMemories } from "./roots.ts";
import { fewestSteps, isRoot, runWalks, seedOf, type Why } from "./walks.ts";

/** What bears on the choice that is in the thinker's context already, each memory by its database id. */
export type InView = Readonly<{
  /** the memories of its recent history: scored with the rest, never shown in the view */
  recent: readonly string[];
  /** the memories the view this one replaces showed: each stays in the running, a little ahead */
  lastView: readonly string[];
  /** the memories of the regions whose thinking is still in its context: never shown, and named by no tie */
  ownRegions: readonly string[];
  /** the block the view comes before: the walks' chance is drawn from it, so the same place chooses the same */
  before: number;
  /** every memory something in its context gives, with the fullest level it is given at there ("line": only listed) */
  given: ReadonlyMap<string, "whole" | "summary" | "gist" | "line">;
}>;

export type Candidates = Readonly<{
  /** each memory there is to choose among, as the ranking reads it */
  rows: readonly RankRow[];
  /** how each memory the walks brought came */
  why: ReadonlyMap<string, readonly Why[]>;
  recent: ReadonlySet<string>;
  lastView: ReadonlySet<string>;
  /** the last view's that nothing found this time */
  heldOver: ReadonlySet<string>;
}>;

type UsefulOf = (lines: ReadonlyMap<string, readonly string[]>) => Useful | null;

/** How near each of these memories is to the state asked with (none: asked with no state). `seen`: the records in view
 * already, which count for no memory's nearness. */
export const nearnessOf = (
  db: Store,
  { state }: Asked,
  ids: readonly string[],
  seen: ReadonlySet<string>,
): Map<string, number> =>
  state === null
    ? new Map()
    : stateNearness(
        db,
        ids.filter((id) => !seen.has(id)),
        state,
        ids.filter((id) => seen.has(id)),
        seen,
      );

/** Each of these memories as the ranking reads it, but for how it came: what a view, its walks and a recall by id all
 * score. */
export function rankRows(
  reads: Reads,
  asked: Asked,
  ids: readonly string[],
  state: ReadonlyMap<string, number>,
  usefulOf: UsefulOf,
): RankRow[] {
  const { db } = reads;
  const linesOf = new Map(ids.map((id) => [id, reads.linesOf(id).map((one) => one.id)]));
  const forgotten = forgottenIn(db, ids);
  const lineRegion = lineRegions(db, [...linesOf.values()].flat());
  return rowsOf(
    ids.map((id) => ({ id, lines: linesOf.get(id) ?? [] })),
    asked.text?.vector ?? null,
    asked.text === null ? new Map() : memoryVectors(reads, asked.text.model, ids),
    {
      useful: usefulOf(linesOf),
      late: regionsSinceOf(
        reads,
        ids.map((id) => ({ id, lines: linesOf.get(id) ?? [], forgotten: forgotten.get(id) ?? new Set() })),
        lineRegion,
      ),
      state,
      written: writtenOf(reads, ids),
    },
  );
}

/** `usefulOf`: which memories (each with its entries) are marked to come a little ahead, and for what (null: none). */
export function candidates(
  reads: Reads,
  asked: Asked,
  inView: InView,
  settings: RankSettings,
  usefulOf: UsefulOf,
): Candidates {
  const db = reads.db;
  const seen = new Set([...inView.recent, ...inView.ownRegions]);
  const all = visibleMemories(db);

  const state = nearnessOf(db, asked, all, seen);
  const everyRow = rankRows(reads, asked, all, state, usefulOf);

  // the roots, then the walks from them, by the score the ranking gives (the state reaches past what is in view
  // already)
  const score = new Map(scoresOf(everyRow, settings).map((one) => [one.row.id, one.final]));
  const why = runWalks(reads, rootLists(db, reads, asked, state, seen), score, seedOf(inView.before));

  // with what they brought, the recent history's, and the last view's as each now stands (one merged since is the
  // memory it was merged into; one deleted since is gone)
  const recent = new Set(inView.recent);
  const lastView = new Set(
    inView.lastView.flatMap((id) => {
      const standing = standingNow(db, id);
      return standing === null ? [] : [standing];
    }),
  );
  const heldOver = new Set([...lastView].filter((id) => !why.has(id) && !recent.has(id)));
  const rowOf = new Map(everyRow.map((row) => [row.id, row]));
  const rows = [...new Set([...why.keys(), ...recent, ...heldOver])].flatMap((id): RankRow[] => {
    const row = rowOf.get(id);
    const came = why.get(id) ?? [];
    // (a recent history's memory comes as found by itself)
    return row === undefined
      ? []
      : [
          {
            ...row,
            root: recent.has(id) || isRoot(came),
            steps: recent.has(id) ? 0 : fewestSteps(came),
            inRecent: recent.has(id),
            lastView: lastView.has(id),
            heldOver: heldOver.has(id),
          },
        ];
  });
  return { rows, why, recent, lastView, heldOver };
}

/** The memory the store holds for an id now: itself, the one the dreamer merged it into, or none (deleted, or never
 * held). */
function standingNow(db: Store, id: string): string | null {
  const gone = goneFromStore(db, id);
  const now = gone === null ? id : gone === "deleted" ? null : gone.mergedInto;
  return now !== null && rows(db, "SELECT 1 FROM memories WHERE id = ? AND visible = 1", now).length > 0 ? now : null;
}
