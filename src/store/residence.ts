/**
 * An entry's place in a memory (its residence link), and the one fact of it worked out as it is written: whether the
 * entry is one of those an experience's memory began with (`links.original`). Anything else an experience's memory
 * holds was added to it later, and is drawn so.
 */

import { originalSql } from "./rules.ts";
import type { Store } from "./store.ts";

/** Whether an entry about to join a memory is an original of it. `inRecent`: the memory was still in sight as recent
 * when the entry was learned. */
export function isOriginal(db: Store, memoryId: string, entryId: string, inRecent: boolean): boolean {
  const row = db
    .query<{ original: number | null }, [number, string, string]>(`SELECT ${originalSql("?3", "?2", "?1")} AS original`)
    .get(inRecent ? 1 : 0, entryId, memoryId);
  return row?.original === 1;
}
