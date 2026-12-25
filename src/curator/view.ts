/**
 * The curator's view, as data: the curator chooses which memories come to mind and at what level, and
 * hands them back as the context holds them (`shared/context`). It numbers nothing and keeps nothing between calls:
 * the context holds which ids are reserved, and the drawer says what is whole and what is a pointer. It draws only to
 * measure: a memory's size is the size the thinker will be sent it at.
 *
 *   gather   what the roots and the walks bring, the recent history's, the last view's       (`candidates.ts`)
 *   rank     each scored by how near it is to what was asked and how it came                 (`rank.ts`)
 *   fit      each at the level that fits the size asked, room kept for those only listed
 *   widen    the regions beside those placed, and the gaps between regions shown, at their summaries
 *   group    those that belong together                                                      (`groups.ts`)
 *   arrange  each group a cluster, each run of regions that follow one another a stretch, then those listed
 */

import { xmlOf } from "../lib/xml.ts";
import { prepareAlone } from "../shared/context/prepare.ts";
import { renderMemories } from "../shared/context/render.ts";
import type { Cluster, Config, Memory, MemoryChunk, Stretch } from "../shared/context/types.ts";
import type { MemoryCame } from "../shared/tool-run.ts";
import { readMemory } from "../store/read-memory.ts";
import { regionNeighbourSql } from "../store/rules.ts";
import type { Store } from "../store/store.ts";
import { type Candidates, candidates, type InView } from "./candidates.ts";
import { fit, type Level, type Placed } from "./fit.ts";
import { groupView, tiesAmong } from "./groups.ts";
import { RANK_DEFAULTS, type RankSettings, rankOrder, type Scored, scoresOf, usefulIn } from "./rank.ts";
import { Reads, rows, rowsIn } from "./reads.ts";
import { lastRecord } from "./region-reads.ts";
import type { Asked } from "./roots.ts";
import { fewestSteps, idOf, isLine, isRoot } from "./walks.ts";

export type { InView } from "./candidates.ts";

/** At most this many memories that also came to mind, a line each. */
const ALSO_CAME_TO_MIND = 60;

/** Regions shown at most this many regions apart have the regions between them shown too. */
const GAP_FILLED = 2;

/** How a memory is drawn to measure it: as the thinker is sent it. */
const DRAWN_AS: Config = { idName: "id", apart: false, everyLearnedAt: false, callHandles: false };

export type { Level } from "./fit.ts";
export type Shown = Readonly<{ id: string; level: Level }>;

export type ViewChosen = Readonly<{
  memories: MemoryChunk[];
  /** how each memory shown or listed came, for the run's record */
  came: readonly MemoryCame[];
}>;

export function curateView(
  db: Store,
  asked: Asked,
  inView: InView,
  o: Readonly<{ count: (text: string) => number; settings?: RankSettings }>,
): ViewChosen {
  const chosen = choose(db, asked, inView, o);
  const { shown, listed, store } = chosen;

  // group, and arrange
  const memories = [...grouped(db, shown, store), ...listed.map((id) => store.at(id, "line"))];
  return { memories, came: chosen.came };
}

/** What one curation chooses: the memories placed, each at its level; the regions shown beside them; those that also
 * came to mind; and the recent history's, which were ranked with the rest and are shown in no view. */
export type Chosen = ReturnType<typeof choose>;

export function choose(
  db: Store,
  asked: Asked,
  inView: InView,
  o: Readonly<{ count: (text: string) => number; settings?: RankSettings }>,
) {
  const settings = o.settings ?? RANK_DEFAULTS;
  const reads = new Reads(db);
  const store = reading(db, o.count);

  // gather
  const previous = lastRecord(db);
  const found = candidates(reads, asked, inView, settings, (lines) =>
    previous === null ? null : usefulIn(reads, previous, lines),
  );

  // rank (a memory of its own thinking, and one that holds nothing it may be shown, is in no view)
  const out = new Set([
    ...inView.ownRegions,
    ...found.rows.filter((row) => store.holdsNothing(row.id)).map((row) => row.id),
  ]);
  const scored = scoresOf(
    found.rows.filter((row) => !out.has(row.id)),
    settings,
  );

  // fit
  const fitted = (size: number): Placed[] =>
    fit(scored, size, {
      sent: (tried) => {
        const at = shownOf(tried);
        return store.sizeOf(
          arranged(
            at,
            [],
            at.map((one) => one.id),
            store,
          ),
        );
      },
      whole: (id) => store.sizeAt(id, "whole"),
      hasGist: store.hasGist,
      oneWhole: true,
    });
  const room = store.sizeOf(listedOf(fitted(settings.size), new Set(), store).map((id) => store.at(id, "line")));
  const ranked = fitted(Math.max(0, settings.size - room));
  const placed = shownOf(ranked);

  // widen
  const beside = regionsBeside(db, placed, new Set([...out, ...found.recent]), found.recent, store);
  const shown = [...placed, ...beside];

  // also came to mind, in the room kept for them
  const listed = within(listedOf(ranked, new Set(shown.map((one) => one.id)), store), room, store);

  const inRecent = found.rows.map((row) => row.id).filter((id) => found.recent.has(id) && !out.has(id));
  return {
    placed,
    beside,
    shown,
    listed,
    inRecent,
    came: cameOf(found, scored, shown, inRecent, listed),
    reads,
    store,
  };
}

// -- reading and measuring -------------------------------------------------------------------------------------------

/** A memory as read, with when its region began and ended where it is a region's. */
type Read = Readonly<{
  memory: Omit<Memory, "level">;
  region: { started: Temporal.Instant; ended: Temporal.Instant } | null;
}>;

/** Who the memories are read and sized for: how they are drawn for it, and whether it is given what only the dreamer
 * is. */
export type Reader = Readonly<{ drawnAs: Config; dreamer: boolean }>;
const THE_THINKER: Reader = { drawnAs: DRAWN_AS, dreamer: false };
export const THE_DREAMER: Reader = {
  drawnAs: { idName: "handle", apart: true, everyLearnedAt: true, callHandles: false },
  dreamer: true,
};

/** The store as one curation reads it: each memory read once, and sized once at each level, as it will be drawn. */
export type Reading = ReturnType<typeof reading>;

export function reading(db: Store, count: (text: string) => number, reader: Reader = THE_THINKER) {
  const read = new Map<string, Read | null>();
  const sizes = new Map<string, number>();
  const neighbours = new Map<string, readonly string[]>();
  const of = (id: string): Read | null => {
    if (!read.has(id)) {
      read.set(id, readMemory(db, id, reader.dreamer));
    }
    return read.get(id) ?? null;
  };
  const at = (id: string, level: Memory["level"]): Memory => {
    const one = of(id);
    if (one === null) {
      throw new Error(`the curator chose a memory the store does not hold: ${id}`);
    }
    return { ...one.memory, level };
  };
  /** a memory by itself as a view holds it: a region's as a stretch of one */
  const alone = (id: string, level: Level): MemoryChunk => {
    const region = of(id)?.region ?? null;
    return region === null ? at(id, level) : [{ ...at(id, level), ...region }];
  };
  const sizeOf = (chunks: MemoryChunk[]): number => (chunks.length === 0 ? 0 : count(drawn(chunks, reader.drawnAs)));
  const sizeAt = (id: string, level: Level): number => {
    const key = `${id} ${level}`;
    const had = sizes.get(key);
    if (had !== undefined) {
      return had;
    }
    const size = sizeOf([alone(id, level)]);
    sizes.set(key, size);
    return size;
  };
  return {
    of,
    at,
    sizeOf,
    sizeAt,
    hasGist: (id: string): boolean => (of(id)?.memory.summaries.gist ?? "") !== "",
    /** nothing in it the thinker may be shown: no entry, or every one forgotten there */
    holdsNothing: (id: string): boolean => {
      const memory = of(id)?.memory;
      return (
        memory === undefined ||
        (memory.entries.length === 0 && memory.addedLater.length === 0 && (memory.firstLook?.entries.length ?? 0) === 0)
      );
    },
    isRegion: (id: string): boolean => (of(id)?.region ?? null) !== null,
    hasSummary: (id: string): boolean => (of(id)?.memory.summaries.summary ?? "").trim() !== "",
    hasLine: (id: string): boolean => (of(id)?.memory.summaries.line ?? "").trim() !== "",
    /** the regions just before and after a region in the store's one sequence */
    neighboursOf: (id: string): readonly string[] => {
      const had = neighbours.get(id);
      if (had !== undefined) {
        return had;
      }
      const [row] = rows<{ before: string | null; after: string | null }>(
        db,
        `SELECT ${regionNeighbourSql("m", "before")} AS before, ${regionNeighbourSql("m", "after")} AS after
          FROM memories m WHERE m.id = ? AND m.experience = 1`,
        id,
      );
      const near = [row?.before ?? null, row?.after ?? null].filter((one) => one !== null);
      neighbours.set(id, near);
      return near;
    },
  };
}

/** Memories as they are sent, with nothing else in view. */
function drawn(chunks: MemoryChunk[], drawnAs: Config): string {
  const ids = { memories: new Map<string, number>(), entries: new Map<string, number>(), sources: new Set<number>() };
  return renderMemories(prepareAlone(chunks, ids), drawnAs).map(xmlOf).join("\n");
}

// -- the fit ---------------------------------------------------------------------------------------------------------

/** The memories shown, each at its level. */
export const shownOf = (placed: readonly Placed[]): Shown[] =>
  placed.flatMap(({ id, level }) => (level === null ? [] : [{ id, level }]));

/** The memories left out that also came to mind, best first: those with a line to list them by. */
function listedOf(ranked: readonly Placed[], shown: ReadonlySet<string>, store: Reading): string[] {
  return ranked
    .filter((one) => one.level === null && !shown.has(one.id) && store.hasLine(one.id))
    .slice(0, ALSO_CAME_TO_MIND)
    .map((one) => one.id);
}

/** As many of those listed, from the first, as the room holds. */
function within(listed: readonly string[], room: number, store: Reading): string[] {
  let kept = [...listed];
  while (kept.length > 0 && store.sizeOf(kept.map((id) => store.at(id, "line"))) > room) {
    kept = kept.slice(0, -1);
  }
  return kept;
}

// -- the regions beside ----------------------------------------------------------------------------------------------

/**
 * The regions shown because of those placed, each at its summary: the region just before and just after each region
 * placed, then the regions between regions shown that are only a few apart, so a run of work reads unbroken. None that
 * is held out, in the recent history, or has no summary.
 */
function regionsBeside(
  db: Store,
  placed: readonly Shown[],
  heldOut: ReadonlySet<string>,
  recent: ReadonlySet<string>,
  store: Reading,
): Shown[] {
  const has = new Set(placed.map((one) => one.id));
  const beside: string[] = [];
  for (const { id } of placed) {
    if (!store.isRegion(id) || recent.has(id)) {
      continue;
    }
    for (const near of store.neighboursOf(id)) {
      if (!has.has(near) && !heldOut.has(near) && !beside.includes(near) && store.hasSummary(near)) {
        beside.push(near);
      }
    }
  }
  const sofar = [...has, ...recent, ...beside];
  const between = regionsBetween(db, sofar).filter(
    (id) => !sofar.includes(id) && !heldOut.has(id) && store.hasSummary(id),
  );
  return [...beside, ...between].map((id) => ({ id, level: "summary" }));
}

/** The regions between these memories' regions where two of them are at most `GAP_FILLED` regions apart, oldest
 * first. */
function regionsBetween(db: Store, ids: readonly string[]): string[] {
  const placed = rowsIn<{ number: number }>(
    db,
    ids,
    (m) => `SELECT region_number AS number FROM memories WHERE experience = 1 AND id IN (${m})`,
  ).map((row) => row.number);
  if (placed.length < 2) {
    return [];
  }
  const all = rows<{ id: string; number: number }>(
    db,
    "SELECT id, region_number AS number FROM memories WHERE region_number >= ? AND region_number <= ? ORDER BY region_number",
    Math.min(...placed),
    Math.max(...placed),
  );
  const isPlaced = new Set(placed);
  const between: string[] = [];
  let gap: string[] = [];
  let open = false;
  for (const region of all) {
    if (!isPlaced.has(region.number)) {
      gap.push(region.id);
      continue;
    }
    if (open && gap.length <= GAP_FILLED) {
      between.push(...gap);
    }
    gap = [];
    open = true;
  }
  return between;
}

// -- the arrangement -------------------------------------------------------------------------------------------------

/**
 * The memories shown as the context holds a view, in `order`: each group a cluster, where its first comes; within a
 * group (or among those in none), each run of regions that follow one another in the store as one stretch, in time
 * order, where the first of them comes. A region with no neighbour shown is a stretch of one.
 */
export function arranged(
  shown: readonly Shown[],
  groups: readonly (readonly string[])[],
  order: readonly string[],
  store: Reading,
): MemoryChunk[] {
  const level = new Map(shown.map((one) => [one.id, one.level]));
  const inOrder = [...new Set([...order, ...shown.map((one) => one.id)])].filter((id) => level.has(id));
  const groupOf = new Map(groups.flatMap((group, at) => group.map((id) => [id, at] as const)));
  const follow = (a: string, b: string): boolean =>
    groupOf.get(a) === groupOf.get(b) && (store.neighboursOf(a).includes(b) || store.neighboursOf(b).includes(a));

  const chunks: MemoryChunk[] = [];
  const clusters = new Map<number, Cluster>();
  const taken = new Set<string>();
  for (const id of inOrder) {
    if (taken.has(id)) {
      continue;
    }
    const piece = store.isRegion(id)
      ? stretchFrom(id, inOrder, follow, level, store)
      : store.at(id, level.get(id) ?? "summary");
    for (const one of Array.isArray(piece) ? piece : [piece]) {
      taken.add(one.databaseId);
    }
    const group = groupOf.get(id);
    if (group === undefined) {
      chunks.push(piece);
      continue;
    }
    const cluster = clusters.get(group) ?? { cluster: [] };
    if (!clusters.has(group)) {
      clusters.set(group, cluster);
      chunks.push(cluster);
    }
    cluster.cluster.push(piece);
  }
  return chunks;
}

/** Memories arranged with those tied most closely to each other in a cluster, wherever they fall into groups: how
 * memories are given to every reader. */
export function grouped(db: Store, shown: readonly Shown[], store: Reading): MemoryChunk[] {
  const ids = shown.map((one) => one.id);
  const groups = groupView(ids, tiesAmong(db, ids));
  return arranged(shown, groups.clusters, groups.order, store);
}

/** The stretch a region is in: every region shown that is reached from it by regions that follow one another. */
function stretchFrom(
  from: string,
  shown: readonly string[],
  follow: (a: string, b: string) => boolean,
  level: ReadonlyMap<string, Level>,
  store: Reading,
): Stretch {
  const run = [from];
  for (const at of run) {
    run.push(...shown.filter((other) => !run.includes(other) && store.isRegion(other) && follow(at, other)));
  }
  return run
    .flatMap((id) => {
      const region = store.of(id)?.region ?? null;
      return region === null ? [] : [{ ...store.at(id, level.get(id) ?? "summary"), ...region }];
    })
    .toSorted((a, b) => Temporal.Instant.compare(a.started, b.started));
}

// -- the run's record ------------------------------------------------------------------------------------------------

/** How each memory shown or listed came: what the ranking knew of it. */
function cameOf(
  found: Candidates,
  scored: readonly Scored[],
  shown: readonly Shown[],
  inRecent: readonly string[],
  listed: readonly string[],
): MemoryCame[] {
  const rankOf = new Map(rankOrder(scored).map((one, at) => [one.row.id, { rank: at + 1, score: one.final }]));
  const came = (memory: string, level: MemoryCame["level"]): MemoryCame => {
    const reasons = found.why.get(memory) ?? [];
    const steps = fewestSteps(reasons);
    const how: MemoryCame["how"] = found.recent.has(memory)
      ? "recent history"
      : found.heldOver.has(memory)
        ? "held from the last view"
        : reasons.length === 0
          ? "beside a placed memory"
          : isRoot(reasons)
            ? "root"
            : "walked";
    // (the walk that brought it the fewest steps out, a root's own first)
    const by =
      how === "root"
        ? reasons.find((one) => one.steps === 0)
        : how === "walked"
          ? reasons.find((one) => one.steps === steps)
          : undefined;
    return {
      memory,
      id: null,
      level,
      how,
      steps: how === "walked" ? steps : null,
      road: how === "walked" ? (by?.pass ?? null) : null,
      lastView: found.lastView.has(memory),
      score: rankOf.get(memory)?.score ?? null,
      rank: rankOf.get(memory)?.rank ?? null,
      ...(by === undefined
        ? {}
        : {
            from: {
              looks: [...new Set(reasons.map((one) => one.look))],
              start: { is: isLine(by.start) ? "entry" : "memory", id: idOf(by.start) },
              via: by.via,
            },
          }),
    };
  };
  return [
    ...shown.map((one) => came(one.id, one.level)),
    // (the recent history's, which the thinker has whole there and no view shows)
    ...inRecent.filter((id) => !shown.some((one) => one.id === id)).map((id) => came(id, "whole")),
    ...listed.map((id) => came(id, "listed")),
  ];
}
