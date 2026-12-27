/**
 * Where the words a source's first look copied stand in the region the source was met in: the text of the region as the
 * state reader read it, the source in it as the thinker had it. Each run of words by itself, exactly or the closest there
 * (`placing.ts`); one found nowhere has no place.
 */

import { Searchable } from "./placing.ts";
import type { Copied } from "./plan.ts";

/** An entry at a place in a region's text: a byte of it, just after the words. */
export type Spot = Readonly<{ entry: string; at: number }>;

export async function spotsOf(looked: readonly Copied[], working: string): Promise<Spot[]> {
  const stretch = new Searchable(working);
  const spots: Spot[] = [];
  for (const { entry, words } of looked) {
    for (const run of words) {
      const found = stretch.find(run);
      if (found !== null) {
        spots.push({ entry, at: Buffer.byteLength(working.slice(0, found.end), "utf8") });
      }
    }
    // (the closest search is slow, and the rest of the run is on this thread)
    await Bun.sleep(0);
  }
  return spots;
}
