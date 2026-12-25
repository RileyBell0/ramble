/**
 * The thinker's recent history: what was last cut from its context, as memory. It is the memories of the
 * latest regions of this chat whose thinking has left the context, whole: the one last cut, which the front of its
 * thinking continues from, and the five before it.
 */

import type { Stretch } from "../shared/context/types.ts";
import { readMemory } from "../store/read-memory.ts";
import type { Store } from "../store/store.ts";
import { firstHeld, type Thinking } from "../thinker/room.ts";

/** How many regions it gives: the one last cut, and the five before. */
const REGIONS = 6;

export function recentHistory(db: Store, thinking: Thinking): Stretch {
  return recentRegions(db, thinking).flatMap(({ id }) => {
    const read = readMemory(db, id);
    return read === null || read.region === null ? [] : [{ ...read.memory, level: "whole" as const, ...read.region }];
  });
}

/** The number of the first region in the recent history: the regions before it have left it, and are the dreamer's to
 * start a look from. With none cut yet in this chat, the chat's first. */
export const settledBefore = (db: Store, thinking: Thinking): number =>
  recentRegions(db, thinking)[0]?.number ?? thinking.firstRegion;

function recentRegions(db: Store, thinking: Thinking): { id: string; number: number }[] {
  return db
    .query<{ id: string; number: number }, [number, number, number]>(
      `SELECT id, region_number AS number FROM memories
        WHERE region_number >= ? AND region_number < ?
        ORDER BY region_number DESC LIMIT ?`,
    )
    .all(thinking.firstRegion, firstHeld(thinking), REGIONS)
    .toReversed();
}
