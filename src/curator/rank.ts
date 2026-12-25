/**
 * The ranking: every memory brought is scored by how near its
 * three vectors are to the text asked with (each by its place among the memories brought, not its raw cosine), and to
 * the thinker's state, with small marks for a root, a few steps out, written to lately, and of use at the last
 * record. A memory of the recent history is scored with the rest (its places count among theirs) but never shown here:
 * the recent history gives it. How much of each is shown is the fit's (`fit.ts`).
 *
 * The memories the last view showed stay in the running at every view made after one, each with a slight mark
 * (`LAST_VIEW_MARK`), so a memory leaves a view only when clearly beaten.
 */

import { DONE_BY_TO_SQL, GROUPED, HELPED, HOLDS, LEARNED_IN, TIES_SQL, WRITTEN_FROM } from "../store/links.ts";
import { lineRegionSql, regionWroteSql } from "../store/rules.ts";
import { decode, type Reads, rows, rowsIn } from "./reads.ts";

/**
 * What a ranking is asked with: the size a view is fitted to, and how much each measure counts where they are averaged
 * (left out, `WEIGHTS`; a recall by words weighs its words more). The ranking's other numbers are constants, each
 * beside where it is used.
 */
export type RankSettings = Readonly<{
  size: number;
  weights?: Readonly<{ state: number; text: number }>;
}>;

/** A view's size, in tokens. */
export const RANK_DEFAULTS: RankSettings = { size: 30_000 };

export type Useful = Readonly<{
  wrote: ReadonlySet<string>;
  linked: ReadonlySet<string>;
  helpedLines: ReadonlySet<string>;
  helpedMemories: ReadonlySet<string>;
}>;

export type RankRow = Readonly<{
  id: string;
  written: number;
  /** the asked text's cosine with what the memory holds, may help with, and its whole text (null: no such vector) */
  scores: readonly (number | null)[];
  root: boolean;
  steps: number | null;
  wrote: boolean;
  linked: boolean;
  helped: boolean;
  regionsSince: number | null;
  inRecent: boolean;
  state: number | null;
  /** shown by the last view, the view this one replaces: it takes `LAST_VIEW_MARK` */
  lastView: boolean;
  /** in the last view and not found this time (no root, walk or recent history brought it): placed among the memories
   * found by each measure, without moving them */
  heldOver: boolean;
}>;

export type Scored = Readonly<{
  row: RankRow;
  measured: boolean;
  memScore: number;
  close: number;
  final: number;
}>;

const round5 = (x: number): number => Number(x.toFixed(5));

function unit64(vector: ArrayLike<number>): Float64Array {
  const out = new Float64Array(vector.length);
  let squares = 0;
  for (let i = 0; i < out.length; i++) {
    const v = vector[i] ?? 0;
    out[i] = v;
    squares += v * v;
  }
  const length = Math.sqrt(squares);
  if (length > 0) {
    for (let i = 0; i < out.length; i++) {
      out[i] = (out[i] ?? 0) / length;
    }
  }
  return out;
}

function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += (a[i] ?? 0) * (b[i] ?? 0);
  }
  return sum;
}

/**
 * The mark of a memory the last view showed, so that small movements in the scores do not swap memories in and out from
 * one view to the next. Every memory of the last view in the running takes it, whether or not a walk brought it. It is
 * added to the final score and not to the closeness the protected top is chosen by. It moves a memory a few places at a view's edge.
 */
export const LAST_VIEW_MARK = 0.05;

/** Each value's place among the others, 0 the least, 1 the most, ties sharing the mean of their places. */
function placesOf(values: readonly (number | null)[]): number[] {
  const n = values.length;
  const out = new Array<number>(n).fill(0);
  const order = values
    .map((v, i) => [v === null ? Number.NEGATIVE_INFINITY : v, i] as const)
    .toSorted((a, b) => a[0] - b[0]);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && order[j + 1]?.[0] === order[i]?.[0]) {
      j++;
    }
    const p = n > 1 ? (i + j) / 2 / (n - 1) : 1;
    for (let t = i; t <= j; t++) {
      out[order[t]?.[1] ?? 0] = p;
    }
    i = j + 1;
  }
  return out;
}

/**
 * Each value's place as `placesOf` gives it among the values not `held`; a held value is placed among
 * those as it would stand among them, its place an equal one's, or halfway between the two it falls between, so that
 * holding a memory over from the last view moves no other memory's place.
 */
function placesWith(values: readonly (number | null)[], held: readonly boolean[]): number[] {
  const found = values.flatMap((v, i) => (held[i] ? [] : [v]));
  if (found.length === 0) {
    return placesOf(values);
  }
  const out = new Array<number>(values.length).fill(0);
  const own = placesOf(found);
  const at = (v: number | null) => (v === null ? Number.NEGATIVE_INFINITY : v);
  const n = found.length;
  let k = 0;
  values.forEach((v, i) => {
    if (!held[i]) {
      out[i] = own[k] ?? 0;
      k++;
      return;
    }
    const below = found.filter((one) => at(one) < at(v)).length;
    const equal = found.filter((one) => at(one) === at(v)).length;
    out[i] =
      n === 1
        ? below + equal > 0
          ? 1
          : 0
        : equal > 0
          ? (below + (equal - 1) / 2) / (n - 1)
          : Math.min(1, Math.max(0, (below - 0.5) / (n - 1)));
  });
  return out;
}

/** How much each counts: the state, and the text asked with. At a view that text is what the thinker just said it is
 * doing, and the state counts twice it. */
const WEIGHTS = { state: 2, text: 1 } as const;
/** Where the thinker gave words of its own (a recall, a cue), they are the text, and the state has a third. What
 * it last said it was doing is not counted beside them: it may have moved on from that since. */
const WORDS_WEIGHTS = { state: 1, text: 2 } as const;

/** `s` ranked towards the words given. */
export const towardsWords = (s: RankSettings): RankSettings => ({ ...s, weights: WORDS_WEIGHTS });

/** The marks added to a memory's score: a root; a few steps out (less the further); written to, linked or found
 * helpful by the last record; written to lately (less the longer ago, `lateMarkOf`); and, to its closeness too, found
 * helpful. */
const ROOT_MARK = 0.05;
const NEAR_MARK = 0.03;
const USEFUL_MARK = 0.1;
const LATE_MARK = 0.1;
const HELPED_MARK = 0.03;

const lateMarkOf = (n: number | null): number => (n === null ? 0 : LATE_MARK / (2 + Math.log2(1 + Math.max(0, n))));

const meanOf = (values: readonly number[]): number | null =>
  values.length === 0 ? null : values.reduce((t, v) => t + v, 0) / values.length;

/** Each memory's row, but for how it came (as if by nothing): the asked text's cosine (`text`, its vector; null: asked
 * with none) with each of its three vectors. */
export function rowsOf(
  memories: readonly Readonly<{ id: string; lines: readonly string[] }>[],
  text: ArrayLike<number> | null,
  vectors: ReadonlyMap<string, ReadonlyMap<string, ArrayLike<number>>>,
  facts: Readonly<{
    useful: Useful | null;
    late: ReadonlyMap<string, number>;
    state: ReadonlyMap<string, number>;
    written: ReadonlyMap<string, number>;
  }>,
): RankRow[] {
  const unit = text === null ? null : unit64(text);
  return memories.map((memory) => {
    const own = vectors.get(memory.id);
    const helpedLines = facts.useful?.helpedLines ?? new Set<string>();
    return {
      id: memory.id,
      written: facts.written.get(memory.id) ?? Number.MAX_SAFE_INTEGER,
      scores: (["holds", "helps", "whole"] as const).map((of) => {
        const v = own?.get(of);
        return v === undefined || unit === null ? null : round5(dot(unit, unit64(v)));
      }),
      root: false,
      steps: null,
      wrote: facts.useful?.wrote.has(memory.id) ?? false,
      linked: facts.useful?.linked.has(memory.id) ?? false,
      helped:
        (facts.useful?.helpedMemories.has(memory.id) ?? false) || memory.lines.some((line) => helpedLines.has(line)),
      regionsSince: facts.late.get(memory.id) ?? null,
      state: facts.state.get(memory.id) ?? null,
      inRecent: false,
      lastView: false,
      heldOver: false,
    };
  });
}

/** Each row's score: its places by the asked text and by the state averaged by their weights, and the marks. A row held
 * over from the last view is placed among the others without moving them (`placesWith`). */
export function scoresOf(rows: readonly RankRow[], s: RankSettings): Scored[] {
  /** each row's place by one value (null: it has none), among those that have one */
  const placed = (read: (row: RankRow) => number | null): (number | null)[] => {
    const having = rows.flatMap((row, i) => {
      const value = read(row);
      return value === null ? [] : [{ i, value, held: row.heldOver }];
    });
    const out = new Array<number | null>(rows.length).fill(null);
    placesWith(
      having.map((one) => one.value),
      having.map((one) => one.held),
    ).forEach((place, k) => {
      out[having[k]?.i ?? -1] = place;
    });
    return out;
  };
  const byText = [0, 1, 2].map((k) => placed((row) => row.scores[k] ?? null));
  const byState = placed((row) => row.state);
  const { state: stateWeight, text: textWeight } = s.weights ?? WEIGHTS;
  return rows.map((r, i) => {
    let sum = 0;
    let weight = 0;
    const text = meanOf(byText.flatMap((places) => places[i] ?? []));
    if (text !== null) {
      sum += textWeight * text;
      weight += textWeight;
    }
    const state = byState[i] ?? null;
    if (state !== null) {
      sum += stateWeight * state;
      weight += stateWeight;
    }
    const measured = weight > 0;
    const memScore = measured ? sum / weight : 0;
    const helped = r.helped ? HELPED_MARK : 0;
    const close = memScore + helped;
    const marks =
      (r.root ? ROOT_MARK : 0) +
      (r.steps === null ? 0 : NEAR_MARK / (1 + r.steps)) +
      (r.wrote || r.linked || r.helped ? USEFUL_MARK : 0) +
      lateMarkOf(r.regionsSince) +
      (r.lastView ? LAST_VIEW_MARK : 0);
    return { row: r, measured, memScore, close, final: close + marks };
  });
}

export function rankOrder(scored: readonly Scored[]): Scored[] {
  return scored.toSorted(
    (a, b) =>
      b.final - a.final ||
      b.memScore - a.memScore ||
      Number(b.measured) - Number(a.measured) ||
      a.row.written - b.row.written,
  );
}

// -- the ranking's reads ---------------------------------------------------------------------------------------------

/** Each memory's three vectors by the model. */
export function memoryVectors(
  reads: Reads,
  model: string,
  ids: readonly string[],
): Map<string, Map<string, Float32Array>> {
  const out = new Map<string, Map<string, Float32Array>>();
  for (const row of rowsIn<{ id: string; of: string; dim: number; vector: Uint8Array }>(
    reads.db,
    ids,
    (m) => `SELECT memory_id AS id, of, dim, vector FROM embeddings
      WHERE memory_id IN (${m}) AND model = ? AND of IN ('holds', 'helps', 'whole')`,
    model,
  )) {
    const vector = decode(row.vector, row.dim);
    if (vector !== null) {
      out.set(row.id, (out.get(row.id) ?? new Map<string, Float32Array>()).set(row.of, vector));
    }
  }
  return out;
}

/** Where each memory was written in the store's order (its rowid). */
export function writtenOf(reads: Reads, ids: readonly string[]): Map<string, number> {
  return new Map(
    rowsIn<{ id: string; written: number }>(
      reads.db,
      ids,
      (m) => `SELECT id, rowid AS written FROM memories WHERE id IN (${m})`,
    ).map((row) => [row.id, row.written]),
  );
}

/** How many records ago each memory was last written to: the newest record of a line it shows (a line the dreamer
 * wrote, the records of the lines it was written from). */
export function regionsSinceOf(
  reads: Reads,
  memories: readonly Readonly<{ id: string; lines: readonly string[]; forgotten: ReadonlySet<string> }>[],
  lineRegion: ReadonlyMap<string, string | null>,
): Map<string, number> {
  const visible = new Map(memories.map((m) => [m.id, m.lines.filter((id) => !m.forgotten.has(id))] as const));
  const regionless = [...new Set([...visible.values()].flat())].filter((id) => (lineRegion.get(id) ?? null) === null);
  const written = writtenRegions(reads, regionless);
  const regionsOfLine = (id: string): readonly string[] => {
    const region = lineRegion.get(id) ?? null;
    return region === null ? (written.get(id) ?? []) : [region];
  };
  const since = new Map<string, number>();
  const asked = [...new Set([...visible.values()].flat().flatMap(regionsOfLine))];
  // (a region is its memory; how many regions ago: how many began after it)
  for (const row of rowsIn<{ id: string; since: number }>(
    reads.db,
    asked,
    (m) => `SELECT r.id, (SELECT count(*) FROM memories later WHERE later.region_number > r.region_number) AS since
      FROM memories r WHERE r.id IN (${m}) AND r.experience = 1`,
  )) {
    since.set(row.id, row.since);
  }
  const out = new Map<string, number>();
  for (const [memory, ids] of visible) {
    const known = ids.flatMap(regionsOfLine).flatMap((region) => {
      const n = since.get(region);
      return n === undefined ? [] : [n];
    });
    if (known.length > 0) {
      out.set(memory, Math.min(...known));
    }
  }
  return out;
}

/** The regions an entry no region learned was written from, through what the dreamer wrote it from (its `written
 * from` links, a gist's among them). */
function writtenRegions(reads: Reads, lines: readonly string[]): Map<string, readonly string[]> {
  const out = new Map<string, readonly string[]>();
  const fromOf = new Map<string, readonly string[]>();
  const regionOf = new Map<string, string | null>();
  let asking = [...new Set(lines)];
  while (asking.length > 0) {
    for (const row of rowsIn<{ id: string; origin: string }>(
      reads.db,
      asking,
      (m) => `SELECT from_id AS id, to_id AS origin FROM links
        WHERE from_id IN (${m}) AND kind = '${WRITTEN_FROM}' AND forgetting IS NULL ORDER BY rowid`,
    )) {
      fromOf.set(row.id, [...(fromOf.get(row.id) ?? []), row.origin]);
    }
    const next = new Set<string>();
    const originals = [...new Set(asking.flatMap((id) => fromOf.get(id) ?? []))].filter((id) => !regionOf.has(id));
    for (const row of rowsIn<{ id: string; region: string | null }>(
      reads.db,
      originals,
      (m) => `SELECT l.id, ${lineRegionSql("l")} AS region FROM entries l WHERE l.id IN (${m})`,
    )) {
      regionOf.set(row.id, row.region);
      if (row.region === null && !fromOf.has(row.id)) {
        next.add(row.id);
      }
    }
    asking = [...next];
  }
  const regionsOfLine = (id: string, seen: Set<string>): string[] =>
    (fromOf.get(id) ?? []).flatMap((from) => {
      if (seen.has(from)) {
        return [];
      }
      seen.add(from);
      const region = regionOf.get(from) ?? null;
      return region === null ? regionsOfLine(from, seen) : [region];
    });
  for (const id of new Set(lines)) {
    const regions = [...new Set(regionsOfLine(id, new Set([id])))];
    if (regions.length > 0) {
      out.set(id, regions);
    }
  }
  return out;
}

/** What the last region did with the memories brought: wrote to them, linked them, said they helped. Read from what
 * the region's learning wrote: the entries learned in it and where they reside, Link's links from them, the groupings
 * Reinforce made in it, and its `helped` links. */
export function usefulIn(reads: Reads, regionId: string, holding: ReadonlyMap<string, readonly string[]>): Useful {
  const db = reads.db;
  const ids = [...holding.keys()];
  const since =
    rows<{ created_at: number }>(db, "SELECT created_at FROM memories WHERE id = ?", regionId)[0]?.created_at ?? null;
  const holdersOf = (lines: ReadonlySet<string>): Set<string> =>
    new Set(ids.filter((id) => (holding.get(id) ?? []).some((line) => lines.has(line))));
  const learned = rows<{ id: string }>(db, `SELECT id FROM (${regionWroteSql("(?1)")})`, regionId).map((row) => row.id);
  const gained = new Set(
    rowsIn<{ id: string }>(
      db,
      learned,
      (m) => `SELECT from_id AS id FROM links WHERE residence = 1 AND to_id IN (${m})`,
    ).map((row) => row.id),
  );
  const linkTo = new Set<string>();
  const tiedLines = new Set<string>();
  // (what each tie an entry learned here is in was done to, by an entry: that is the one linked)
  const linkedBy = (end: "from_id" | "to_id") =>
    rowsIn<{ is: string; id: string; created_by: string }>(
      db,
      learned,
      (m) => `SELECT iif(turned, from_is, to_is) AS "is", iif(turned, from_id, to_id) AS id, created_by
        FROM (SELECT *, kind IN (${DONE_BY_TO_SQL}) AS turned FROM links WHERE ${end} IN (${m}) AND kind IN (${TIES_SQL}))
        WHERE iif(turned, to_is, from_is) = 'entry'`,
    );
  for (const row of [...linkedBy("from_id"), ...linkedBy("to_id")]) {
    if (row.is === "memory") {
      linkTo.add(row.id);
    } else if (row.created_by === "link") {
      tiedLines.add(row.id);
    }
  }
  for (const id of holdersOf(tiedLines)) {
    linkTo.add(id);
  }
  const summarised = new Set(
    rowsIn<{ memory_id: string }>(
      db,
      ids,
      (m) =>
        `SELECT memory_id FROM events WHERE memory_id IN (${m}) AND at >= ? AND kind = 'summarised' AND region = ?`,
      since,
      regionId,
    ).map((row) => row.memory_id),
  );
  const reinforced = new Set<string>();
  const earlierNamed = new Set<string>();
  for (const one of rows<{ is: string; id: string; region: string | null }>(
    db,
    `SELECT member.to_is AS "is", member.to_id AS id,
        CASE WHEN member.to_is = 'entry' THEN (SELECT ${lineRegionSql("l")} FROM entries l WHERE l.id = member.to_id) END AS region
      FROM links made JOIN memories g ON g.id = made.from_id AND g.visible = 0
      JOIN links member ON member.from_id = g.id AND member.kind IN ('${HOLDS}', '${GROUPED}')
      WHERE made.to_id = ? AND made.kind = '${LEARNED_IN}' AND made.from_is = 'memory'`,
    regionId,
  )) {
    if (one.is === "memory") {
      reinforced.add(one.id);
    } else if (one.region !== regionId) {
      earlierNamed.add(one.id);
    }
  }
  for (const id of holdersOf(earlierNamed)) {
    reinforced.add(id);
  }
  const helped = rows<{ is: string; id: string }>(
    db,
    `SELECT to_is AS "is", to_id AS id FROM links WHERE from_id = ? AND kind = '${HELPED}' AND forgetting IS NULL`,
    regionId,
  );
  return {
    wrote: new Set([...gained, ...summarised]),
    linked: new Set([...linkTo, ...reinforced]),
    helpedLines: new Set(helped.filter((one) => one.is === "entry").map((one) => one.id)),
    helpedMemories: new Set(helped.filter((one) => one.is === "memory").map((one) => one.id)),
  };
}
