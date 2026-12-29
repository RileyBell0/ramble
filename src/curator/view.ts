/**
 * The curator's view, as data: the curator chooses which memories come to mind and at what level, and
 * hands them back as the context holds them (`shared/context`). It numbers nothing and keeps nothing between calls:
 * the context holds which ids are reserved, and the drawer says what is whole and what is a pointer. It draws only to
 * measure: a memory's size is what it comes to drawn by itself as the thinker is sent it, and a view is fitted by
 * adding those up.
 *
 *   gather   the memories found: for a view, a look or a recall by words the crowd feeds, the memories the crowd
 *            stands on most, as many as leave a view's list of them left out; where there is no crowd, and for a
 *            recall by id, what a walk from the roots finds, and the last view's (`candidates.ts`)
 *   order    those found by their scores, the best first
 *   fit      each at the level that fits the size asked, room kept for those only listed
 *   widen    the experiences either side of any placed whole, whole too, whatever they come to
 *   group    those that belong together                                                      (`groups.ts`)
 *   arrange  each group a cluster, each run of experiences shown whole that follow one another a stretch, then those listed
 */

import { xmlOf } from "../lib/xml.ts";
import { prepareAlone } from "../shared/context/prepare.ts";
import { renderMemories } from "../shared/context/render.ts";
import type { Cluster, Config, Memory, MemoryChunk, Stretch } from "../shared/context/types.ts";
import type { MemoryCame } from "../shared/tool-run.ts";
import { readMemory } from "../store/read-memory.ts";
import { regionNeighbourSql } from "../store/rules.ts";
import type { Store } from "../store/store.ts";
import { type Candidates, candidates, type FromCrowd, fromCrowd, type InView } from "./candidates.ts";
import { fit, type Level, type Placed } from "./fit.ts";
import { groupView, tiesAmong } from "./groups.ts";
import { RANK_DEFAULTS, type RankSettings, rankOrder, type Scored, usefulIn } from "./rank.ts";
import { Reads, rows } from "./reads.ts";
import { lastRecord } from "./region-reads.ts";
import type { Asked } from "./roots.ts";

export type { InView } from "./candidates.ts";

/** At most this many memories that also came to mind, a line each, at a view's close. It is the one number wherever
 * the crowd feeds a curation, a view's or a look's: memories are taken from the crowd until the fit leaves this many
 * out (`fedByCrowd`), and these are the ones kept of those left out. In a view they are the ones listed; a look
 * gives some of them by their gists. */
const ALSO_CAME_TO_MIND = 20;

/** At most this many of those left out are kept where a walk found them and they are not a view's: for a recall by
 * id, and for a look or a recall by words where there is no crowd. */
const LEFT_OUT_KEPT = 60;

/** How a memory is drawn to measure it: as the thinker is sent it. */
const DRAWN_AS: Config = { idName: "id", apart: false, everyLearnedAt: false, callHandles: false };

export type { Level } from "./fit.ts";
export type Shown = Readonly<{ id: string; level: Level }>;

export type ViewChosen = Readonly<{
  memories: MemoryChunk[];
  /** how each memory shown or listed came, for the run's record */
  came: readonly MemoryCame[];
}>;

/** How a curation is made: how its memories are sized; what it is ranked and fitted by; where the crowd feeds it, the
 * crowd's places, the most stood on first; and, where a walk finds it, how many of those left out it keeps (a view:
 * those it lists). */
type Making = Readonly<{
  count: (text: string) => number;
  settings?: RankSettings;
  crowd?: readonly string[] | null;
  leftOut?: number;
}>;

/** A view at a cut. `crowd`: the crowd's places, the most stood on first (null: there is no crowd, and the view is
 * found by its roots and the walk from them). */
export function curateView(
  db: Store,
  asked: Asked,
  inView: InView,
  o: Readonly<{ count: (text: string) => number; settings?: RankSettings; crowd?: readonly string[] | null }>,
): ViewChosen {
  const chosen = choose(db, asked, inView, { ...o, leftOut: ALSO_CAME_TO_MIND });
  const { shown, listed, store } = chosen;

  // group, and arrange
  const memories = [...grouped(db, shown, store), ...listed.map((id) => store.at(id, "line"))];
  return { memories, came: chosen.came };
}

/** What one curation comes to before it is made a view or a look: the memories placed in a view's size, each at its level;
 * the first of those left out that also came to mind, and the room a view keeps to list them in; and the recent history's,
 * which no view shows (none for one asked to start from what it is given alone, a recall by id, which is about that). */
export type Ranked = ReturnType<typeof rankedAndFitted>;

export function rankedAndFitted(db: Store, asked: Asked, inView: InView, o: Making) {
  const settings = o.settings ?? RANK_DEFAULTS;
  const reads = new Reads(db);
  const store = reading(db, o.count);
  const previous = lastRecord(db);
  const standing = {
    usefulOf: (holding: ReadonlyMap<string, readonly string[]>) =>
      previous === null ? null : usefulIn(reads, previous, holding),
    dreamersChanges: true,
  };
  const crowd = asked.startsAlone || asked.starts.length > 0 ? null : (o.crowd ?? null);
  const most = crowd === null ? (o.leftOut ?? LEFT_OUT_KEPT) : ALSO_CAME_TO_MIND;
  const fitted = (found: readonly Scored[]) => fittedFrom(found, settings.size, most, store);

  // gather, then order and fit
  const { found, ...placing } =
    crowd === null
      ? walked(candidates(reads, asked, inView, settings, standing), fitted)
      : fedByCrowd(fromCrowd(reads, asked, inView, settings, standing, crowd), fitted, most);
  const inRecent = asked.startsAlone ? [] : inView.recent.filter((id) => found.memories.has(id));
  return { found, ...placing, inRecent, reads, store };
}

/** What the memories found come to: each placed in the size at its level, in the order of their scores; those kept of
 * the ones left out; and the room a view keeps to list those in. */
type Fitted = Readonly<{
  ranked: readonly Scored[];
  placed: readonly Shown[];
  leftOut: readonly string[];
  room: number;
  /** how many the fit left out that have a line to list them by */
  linedOut: number;
}>;

/**
 * The one way from the memories found to what is shown, whoever found them: ordered by their scores, the best first
 * (of two that score the same, the one found first), and fitted to the size less the room for those listed. Those
 * kept of the ones the fit left out are the first `most` with a line to list them by. Nothing here knows who found
 * them, so the same memories found give the same view.
 */
function fittedFrom(found: readonly Scored[], size: number, most: number, store: Reading): Fitted {
  const ranked = rankOrder(found);
  const ids = ranked.map((one) => one.id);
  const fitted = (room: number): readonly Placed[] =>
    fit(ids, room, {
      // (each memory's own size at its level, measured once and added up. It is near what they come to drawn together
      // and not the same: over it where two of them hold the same entry, which is drawn once, and a little under it
      // for what joining them adds and for ids, which run longer in a whole view. A view's size is aimed at, not kept to the token; and the fit tries many
      // arrangements, each of which drawn whole to be measured would cost more than all the rest of a curation)
      sent: (tried) => tried.reduce((sum, { id, level }) => sum + (level === null ? 0 : store.sizeAt(id, level)), 0),
      whole: (id) => store.sizeAt(id, "whole"),
      hasGist: store.hasGist,
      oneWhole: true,
    });
  const linedOut = (placed: readonly Placed[]): string[] =>
    placed.flatMap((one) => (one.level === null && store.hasLine(one.id) ? [one.id] : []));
  const listedOf = (placed: readonly Placed[]): string[] => linedOut(placed).slice(0, most);
  const room = store.sizeOf(listedOf(fitted(size)).map((id) => store.at(id, "line")));
  const placed = fitted(Math.max(0, size - room));
  return {
    ranked,
    placed: shownOf(placed),
    leftOut: listedOf(placed),
    room,
    linedOut: linedOut(placed).length,
  };
}

/** A look found by its roots and the walk from them: all it found, fitted. */
function walked(found: Candidates, fitted: (found: readonly Scored[]) => Fitted) {
  const { placed, leftOut, room } = fitted(found.ranked);
  return { found, placed, leftOut, room };
}

/**
 * A curation the crowd feeds: a view's, or the one a look or a recall by words is drawn from. Its memories are taken
 * from where the crowd stands, the most stood on first, one at a time, and what is taken so far is ordered and
 * fitted as any curation's is, to a view's size. While all of them fit whole the fit shows them so; as more are taken
 * it shows the lowest by a summary, then a gist, and leaves the last out. The taking stops at the first number at
 * which the fit leaves out `most` that have a line to list them by: a view's list of those that also came to mind is
 * then full, and in a view they are the ones listed. So it is of where the crowd is, spread over the fit's levels,
 * and not of everything the crowd touches. Where the crowd stands on too few to fill the list, all are taken. A look
 * then brings as much of it as its own room holds (`looks.ts`).
 */
function fedByCrowd(
  { order, memories, lastView }: FromCrowd,
  fitted: (found: readonly Scored[]) => Fitted,
  most: number,
) {
  const taking = (n: number): Fitted => fitted(order.slice(0, n));
  // (a fit always shows one at least, so with `most` taken or fewer it cannot have left `most` out: the taking begins
  // one past that, which is where taking them one at a time from the first would have come to)
  let taken = Math.min(most + 1, order.length);
  let now = taking(taken);
  while (taken < order.length && now.linedOut < most) {
    taken += 1;
    now = taking(taken);
  }
  const { ranked, placed, leftOut, room } = now;
  const crowd = new Map(order.map((one, at) => [one.id, at + 1] as const));
  return { found: { ranked, memories, ways: new Map(), lastView, crowd } satisfies Candidates, placed, leftOut, room };
}

/** What a view shows: the memories placed, the experiences beside those placed whole, and those listed. */
export function choose(db: Store, asked: Asked, inView: InView, o: Making) {
  const ranked = rankedAndFitted(db, asked, inView, o);
  const { found, placed, inRecent, reads, store } = ranked;

  // widen (the recent history is in front of the thinker already, and no view shows it)
  const beside = eitherSide(placed, inView, inView.recent, store);
  const shown = withSides(placed, beside);

  // also came to mind, in the room kept for them
  const isShown = new Set(shown.map((one) => one.id));
  const listed = within(
    ranked.leftOut.filter((id) => !isShown.has(id)),
    ranked.room,
    store,
  );
  const came = cameOf(
    ranked,
    [
      ...shown,
      // (the recent history's, which the thinker has whole there and no view shows)
      ...inRecent.map((id) => ({ id, level: "whole" as const })),
      ...listed.map((id) => ({ id, level: "listed" as const })),
    ],
    beside,
  );
  return { found, placed, beside, shown, listed, inRecent, came, reads, store };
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
    const says = one.region !== null && (level === "summary" || level === "gist") ? { when: one.region } : {};
    return { ...one.memory, level, ...says };
  };
  /** experiences whole, as a stretch, in time order */
  const stretch = (ids: readonly string[]): Stretch =>
    ids
      .flatMap((id) => {
        const region = of(id)?.region ?? null;
        return region === null ? [] : [{ ...at(id, "whole"), ...region }];
      })
      .toSorted((a, b) => Temporal.Instant.compare(a.started, b.started));
  const isRegion = (id: string): boolean => (of(id)?.region ?? null) !== null;
  const sizeOf = (chunks: MemoryChunk[]): number => (chunks.length === 0 ? 0 : count(drawn(chunks, reader.drawnAs)));
  const sizeAt = (id: string, level: Level): number => {
    const key = `${id} ${level}`;
    const had = sizes.get(key);
    if (had !== undefined) {
      return had;
    }
    const size = sizeOf([level === "whole" && isRegion(id) ? stretch([id]) : at(id, level)]);
    sizes.set(key, size);
    return size;
  };
  return {
    of,
    at,
    stretch,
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
    isRegion,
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

/** As many of those listed, from the first, as the room holds. */
function within(listed: readonly string[], room: number, store: Reading): string[] {
  let kept = [...listed];
  while (kept.length > 0 && store.sizeOf(kept.map((id) => store.at(id, "line"))) > room) {
    kept = kept.slice(0, -1);
  }
  return kept;
}

// -- the experiences either side -------------------------------------------------------------------------------------

/**
 * The experiences that come with those a view or a look shows whole, whole too, so that together they are a stretch: the
 * one just before each and the one just after, for a broader view of what was happening around it; and one missing alone
 * between two that are then whole, or between one and the recent history. They are not ranked, take no room of what they come
 * with, and bring none of their own. One shown by its summary or gist brings nothing: that says already what happened then.
 *
 * One in view whole already is among them, to be drawn as the pointer to it. None is of the thinker's own regions still in
 * its context, one of `notShown`, or one with nothing to show.
 */
export function eitherSide(
  shown: readonly Shown[],
  { recent, ownRegions }: InView,
  notShown: readonly string[],
  store: Reading,
): string[] {
  const whole = new Set(shown.flatMap(({ id, level }) => (level === "whole" && store.isRegion(id) ? [id] : [])));
  if (whole.size === 0) {
    return [];
  }
  const kept = new Set([...ownRegions, ...notShown]);
  const beside = (of: Iterable<string>): string[] =>
    [...new Set([...of].flatMap(store.neighboursOf))].filter(
      (id) => !whole.has(id) && !kept.has(id) && !store.holdsNothing(id),
    );
  const sides = beside(whole);
  const run = new Set([...whole, ...sides, ...recent]);
  const between = beside(run).filter((id) => {
    const near = store.neighboursOf(id);
    return !run.has(id) && near.length === 2 && near.every((one) => run.has(one));
  });
  return [...sides, ...between];
}

/** What is shown with the experiences either side: each whole, one shown already by less in the place it had. */
export function withSides(shown: readonly Shown[], beside: readonly string[]): Shown[] {
  const sides = new Set(beside);
  const had = new Set(shown.map((one) => one.id));
  return [
    ...shown.map((one): Shown => (sides.has(one.id) ? { ...one, level: "whole" } : one)),
    ...beside.filter((id) => !had.has(id)).map((id): Shown => ({ id, level: "whole" })),
  ];
}

// -- the arrangement -------------------------------------------------------------------------------------------------

/** The experiences shown whole, each run of those that follow one another in the store together. */
function runsOf(shown: readonly Shown[], store: Reading): string[][] {
  const left = new Set(shown.flatMap(({ id, level }) => (level === "whole" && store.isRegion(id) ? [id] : [])));
  const runs: string[][] = [];
  for (const id of left) {
    const run = [id];
    for (const at of run) {
      left.delete(at);
      run.push(...store.neighboursOf(at).filter((near) => left.has(near) && !run.includes(near)));
    }
    runs.push(run);
  }
  return runs;
}

/**
 * The memories shown as the context holds a view, in `order`: each group a cluster, where its first comes, and each run
 * of experiences shown whole one stretch, where the first of them comes. Any other memory stands by itself, an
 * experience's shown by its summary or gist among them: a stretch is of entries.
 */
export function arranged(
  shown: readonly Shown[],
  groups: readonly (readonly string[])[],
  order: readonly string[],
  store: Reading,
): MemoryChunk[] {
  const level = new Map(shown.map((one) => [one.id, one.level]));
  const inOrder = [...new Set([...order, ...level.keys()])].filter((id) => level.has(id));
  const groupOf = new Map(groups.flatMap((group, at) => group.map((id) => [id, at] as const)));
  const runOf = new Map(runsOf(shown, store).flatMap((run) => run.map((id) => [id, run] as const)));

  const chunks: MemoryChunk[] = [];
  const clusters = new Map<number, Cluster>();
  const taken = new Set<string>();
  for (const id of inOrder) {
    if (taken.has(id)) {
      continue;
    }
    const run = runOf.get(id);
    const piece = run === undefined ? store.at(id, level.get(id) ?? "summary") : store.stretch(run);
    for (const one of run ?? [id]) {
      taken.add(one);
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
  const groups = groupView(ids, tiesAmong(db, ids), runsOf(shown, store));
  return arranged(shown, groups.clusters, groups.order, store);
}

// -- the run's record ------------------------------------------------------------------------------------------------

/** How each memory shown or listed came (`beside`: those that are whole for being beside one that is), and its score and
 * place among those ranked (the recent history's has a score alone: it is not ranked). */
export function cameOf(
  { found: { ranked, memories, ways, lastView, crowd }, inRecent }: Ranked,
  shown: readonly Readonly<{ id: string; level: MemoryCame["level"] }>[],
  beside: readonly string[],
): MemoryCame[] {
  const rankOf = new Map(ranked.map((one, at) => [one.id, { rank: at + 1, score: one.score }]));
  const recent = new Set(inRecent);
  const isBeside = new Set(beside);
  return shown.map(({ id: memory, level }): MemoryCame => {
    const way = isBeside.has(memory) ? undefined : ways.get(memory);
    const place = rankOf.get(memory);
    const inCrowd = isBeside.has(memory) || recent.has(memory) ? undefined : crowd?.get(memory);
    const how: MemoryCame["how"] = isBeside.has(memory)
      ? "beside a placed memory"
      : recent.has(memory)
        ? "recent history"
        : inCrowd !== undefined
          ? "from the crowd"
          : way === undefined
            ? "held from the last view"
            : way.steps === 0
              ? "root"
              : "walked";
    return {
      memory,
      id: null,
      level,
      how,
      steps: how === "walked" ? (way?.steps ?? null) : null,
      road: null,
      lastView: lastView.has(memory),
      score: place?.score ?? (recent.has(memory) ? (memories.get(memory)?.score ?? null) : null),
      rank: place?.rank ?? null,
      ...(inCrowd === undefined ? {} : { crowd: inCrowd }),
      ...(way === undefined ? {} : { from: { looks: [], start: way.root, via: way.via } }),
    };
  });
}
