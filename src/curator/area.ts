/**
 * An area: what the curator hands the dreamer to look over. A curation as any other (the same walks,
 * ranking and fit as a view's), asked differently:
 *
 *   from       it starts from the memories it is given, and those are in it whole
 *   by         meaning alone: nobody is at work, so there is no line of what is being done and no state. What it is
 *              nearest to is the words given with it, or else what the memories it starts from hold
 *   forgotten  entries forgotten in a memory are seen, since the dreamer may bring them back
 *   first      a memory that has changed since the dreamer last saw it whole comes a little ahead; what the dreamer
 *              itself wrote or reworded does not count as written lately, or it would be sent back to what it has just done
 */

import type { MemoryChunk } from "../shared/context/types.ts";
import type { Store } from "../store/store.ts";
import { candidates, type InView, scoresOf } from "./candidates.ts";
import { fit, type Placed } from "./fit.ts";
import { memoryVectors, RANK_DEFAULTS, rankOrder, type Useful } from "./rank.ts";
import { Reads, rows, rowsIn } from "./reads.ts";
import type { Embedded } from "./roots.ts";
import { arranged, grouped, type Reading, reading, type Shown, shownOf, THE_DREAMER } from "./view.ts";
import { oneStepOut } from "./walks.ts";

/** The size of an area as it is sent, in tokens. (`tokensIn` runs low, and the dreamer's instructions and tools come on top: what is sent can be a third larger.) */
const AREA_SIZE = 60_000;
/** About what a pointer to a memory takes. */
const POINTER_SIZE = 20;

/** Where an area starts: from these memories, near these words, or both. */
export type AreaFrom = Readonly<{ memories: readonly string[]; near: Embedded | null }>;

/** An area: its memories, those it starts from first, each whole or by its summary; and its size as sent. */
export type Area = Readonly<{ members: readonly Shown[]; tokens: number }>;

/** Nobody is at work, so nothing is in view. */
const NOTHING_IN_VIEW: InView = {
  recent: [],
  lastView: [],
  lastViewEntries: [],
  ownRegions: [],
  before: Number.MAX_SAFE_INTEGER,
  given: new Map(),
};

export function areaFrom(db: Store, from: AreaFrom, count: (text: string) => number): Area {
  const reads = new Reads(db, { seesForgotten: true });
  const store = reading(db, count, THE_DREAMER);
  const near = from.near ?? whatTheyHold(reads, from.memories);

  // gather
  const found = candidates(
    reads,
    { starts: from.memories.map((id) => ({ is: "memory", id })), startsAlone: false, text: near, state: null },
    NOTHING_IN_VIEW,
    RANK_DEFAULTS,
    { usefulOf: aheadIfChanged(db), dreamersChanges: false },
  );

  // rank all but those it starts from, which are in it whatever else is
  const starts: Shown[] = from.memories.map((id) => ({ id, level: "whole" }));
  const rest = found.ranked.map((one) => one.id).filter((id) => !from.memories.includes(id));

  // fit (an area has no gists: a memory that would come at its gist comes by its summary)
  const withStarts = (placed: readonly Placed[]): Shown[] => [
    ...starts,
    ...shownOf(placed).map(({ id, level }): Shown => ({ id, level: level === "gist" ? "summary" : level })),
  ];
  const sizeOf = (shown: readonly Shown[]): number => store.sizeOf(ungrouped(store, shown));
  const taken = sizeOf(starts);
  const room = AREA_SIZE - taken;
  const members =
    room <= 0
      ? starts
      : withStarts(
          fit(rest, room, {
            sent: (placed) => sizeOf(withStarts(placed)) - taken,
            whole: (id) => store.sizeAt(id, "whole"),
            hasGist: store.hasGist,
            oneWhole: false,
          }),
        );
  return { members, tokens: store.sizeOf(areaChunks(db, store, members)) };
}

/** What the walk reaches one step out from a memory, nearest to what it holds first: each there is room for, by its
 * summary, or as a pointer where the look has been shown it (`shown`). */
export function aroundMemory(
  db: Store,
  memory: string,
  shown: ReadonlyMap<string, unknown>,
  room: number,
  count: (text: string) => number,
): string[] {
  const reads = new Reads(db, { seesForgotten: true });
  const store = reading(db, count, THE_DREAMER);
  const layer = oneStepOut(reads, memory);
  if (layer.length === 0) {
    return [];
  }
  const asked = { text: whatTheyHold(reads, [memory]), state: null };
  const scores = scoresOf(reads, asked, layer, RANK_DEFAULTS, {
    recentWork: new Set(),
    lastView: new Set(),
    usefulOf: aheadIfChanged(db),
    dreamersChanges: false,
  });
  const ranked = rankOrder([...scores.memories.values()]).map((one) => one.id);
  let left = room;
  return ranked.filter((id) => {
    const size = shown.has(id) ? POINTER_SIZE : store.sizeAt(id, "summary");
    if (size > left) {
      return false;
    }
    left -= size;
    return true;
  });
}

/** Memories as an area holds them: in clusters, each run of regions a stretch. A source's memory that holds nothing is
 * not shown, and any other that holds nothing has no summary to give, so it is shown whole: empty. */
export const areaChunks = (db: Store, store: Reading, members: readonly Shown[]): MemoryChunk[] =>
  grouped(db, held(store, members), store);

/** The same in no clusters, to measure it by. */
function ungrouped(store: Reading, members: readonly Shown[]): MemoryChunk[] {
  const shown = held(store, members);
  return arranged(
    shown,
    [],
    shown.map((one) => one.id),
    store,
  );
}

const held = (store: Reading, members: readonly Shown[]): Shown[] =>
  members.flatMap((one): Shown[] => {
    if (store.of(one.id) === null || (store.holdsNothing(one.id) && !store.isRegion(one.id))) {
      return [];
    }
    return [store.holdsNothing(one.id) ? { id: one.id, level: "whole" } : one];
  });

/** What these memories hold, as one vector: the middle of their summaries' (null: none has one). */
function whatTheyHold(reads: Reads, memories: readonly string[]): Embedded | null {
  const [most] = rowsIn<{ model: string; n: number }>(
    reads.db,
    memories,
    (m) =>
      `SELECT model, count(*) AS n FROM embeddings WHERE memory_id IN (${m}) GROUP BY model ORDER BY n DESC, model`,
  );
  if (most === undefined) {
    return null;
  }
  const held = [...memoryVectors(reads, most.model, memories).values()].flatMap((one) => one.get("holds") ?? []);
  const [first] = held;
  if (first === undefined) {
    return null;
  }
  const middle = new Float32Array(first.length);
  for (const vector of held) {
    const length = Math.hypot(...vector);
    for (let i = 0; i < middle.length; i += 1) {
      middle[i] = (middle[i] ?? 0) + (vector[i] ?? 0) / length;
    }
  }
  const length = Math.hypot(...middle);
  return { model: most.model, vector: middle.map((x) => x / length) };
}

/** What brings a memory a little ahead: that it has changed since the dreamer saw it, as one that mattered last time does
 * in a view. */
const aheadIfChanged =
  (db: Store) =>
  (lines: ReadonlyMap<string, readonly string[]>): Useful => ({
    wrote: changedSinceSeen(db, [...lines.keys()]),
    linked: new Set(),
    helpedLines: new Set(),
    helpedMemories: new Set(),
  });

/** Those of `memories` that have gained an entry since the dreamer last saw them whole, or that it never has. */
function changedSinceSeen(db: Store, memories: readonly string[]): Set<string> {
  return new Set(
    rowsIn<{ id: string }>(
      db,
      memories,
      (m) => `SELECT m.id FROM memories m WHERE m.id IN (${m})
        AND COALESCE((SELECT max(l.created_at) FROM links l WHERE l.from_id = m.id AND l.residence = 1), 0)
          > COALESCE(m.looked_at, 0)`,
    ).map((row) => row.id),
  );
}

/** Of `memories`, those the store holds and may show. */
export const standingAmong = (db: Store, memories: readonly string[]): string[] =>
  memories.filter((id) => rows(db, "SELECT 1 FROM memories WHERE id = ? AND visible = 1", id).length > 0);
