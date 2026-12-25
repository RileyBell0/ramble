/**
 * What is in the thinker's context that bears on a curation, read off the context itself. The curator
 * keeps nothing between calls: the context holds every memory it was shown, as data.
 */

import type { Context, Memory } from "../shared/context/types.ts";
import { memoriesIn, memoriesShown } from "../shared/context/util.ts";
import type { InView } from "./candidates.ts";

/** A level a memory is shown at, fullest first. */
export const LEVELS = ["whole", "summary", "gist", "line"] as const;

/**
 * `ownRegions`: the memories of the regions whose thinking is still in the context (the caller's to say: the context
 * does not hold which of its blocks have been learned). `before`: the block the curation comes before.
 */
export function inViewOf(context: Context, ownRegions: readonly string[], before: number): InView {
  const given = new Map<string, Memory["level"]>();
  const give = (memory: Memory): void => {
    const had = given.get(memory.databaseId);
    if (had === undefined || LEVELS.indexOf(memory.level) < LEVELS.indexOf(had)) {
      given.set(memory.databaseId, memory.level);
    }
  };
  for (const memory of memoriesShown(context)) {
    give(memory);
  }
  const last = context.blocks.findLast((block) => block.kind === "view" && block.atCut);
  return {
    recent: context.recent.map((memory) => memory.databaseId),
    // (the newest view, which the next one follows on from; those it only listed are not held in the running)
    lastView: memoriesIn(last?.kind === "view" ? last.memories : (context.memories?.memories ?? []))
      .filter((memory) => memory.level !== "line")
      .map((memory) => memory.databaseId),
    ownRegions,
    before,
    given,
  };
}
