/** What a recall by id brings: the layer one step out from the memory or entry, ranked, as many as the caller fits. */

import type { Store } from "../store/store.ts";
import { nearnessOf, rankRows } from "./candidates.ts";
import { RANK_DEFAULTS, rankOrder, scoresOf, towardsWords, usefulIn } from "./rank.ts";
import { Reads } from "./reads.ts";
import { lastRecord } from "./region-reads.ts";
import type { Asked } from "./roots.ts";
import { type Key, oneStepOut } from "./walks.ts";

/** The layer one step out from a memory or an entry recalled by its id, ranked as a view ranks and fitted at gists by
 * `fit`. */
export function recallLayer(
  db: Store,
  start: Key,
  ask: Asked,
  o: Readonly<{
    leaveOut: ReadonlySet<string>;
    inView: ReadonlySet<string>;
    pointAt: (id: string) => boolean;
    hasGist: (id: string) => boolean;
    /** the first of those ranked whose gists fit the room, at least one */
    fit: (ranked: readonly string[]) => string[];
  }>,
): { ids: string[]; more: number; pointers: string[] } {
  const reads = new Reads(db);
  const layer: string[] = [];
  const open: string[] = [];
  const shown: string[] = [];
  for (const id of oneStepOut(reads, start)) {
    if (o.leaveOut.has(id)) {
      continue;
    }
    open.push(id);
    if (!o.inView.has(id)) {
      // (one with no gist, a message nothing was learned from say, has nothing to show here)
      if (o.hasGist(id)) {
        layer.push(id);
      }
    } else if (o.pointAt(id)) {
      shown.push(id);
    }
  }
  if (layer.length === 0 && shown.length === 0) {
    return { ids: [], more: 0, pointers: [] };
  }
  const ranked = nearestFirst(db, reads, layer, ask);
  const given = o.fit(ranked);
  const isShown = new Set(shown);
  const pointers = shown.length === 0 ? [] : o.fit(nearestFirst(db, reads, open, ask)).filter((id) => isShown.has(id));
  return { ids: given, more: ranked.length - given.length, pointers };
}

/** Memories in the order a walk and a view would have them, by the same score, its marks included. */
export function nearestFirst(db: Store, reads: Reads, ids: readonly string[], ask: Asked): string[] {
  if (ids.length === 0) {
    return [];
  }
  const previous = lastRecord(db);
  const rows = rankRows(reads, ask, ids, nearnessOf(db, ask, ids, new Set()), (lines) =>
    previous === null ? null : usefulIn(reads, previous, lines),
  );
  return rankOrder(scoresOf(rows, towardsWords(RANK_DEFAULTS))).map((one) => one.row.id);
}
