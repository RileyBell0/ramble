/**
 * How near each memory and entry is to the thinker's state now, by smell, and where a look starts.
 *
 * A smell is compared with the state's near reading (`shared/state-readings.ts`), each with what every reading has in
 * common, the mean of the regions' stretches, taken off it. So a nearness is a real distance and not a place in a list: 0
 * is ordinary, above it nearer, below it off topic.
 *
 *   an entry   the moments it carries (nearly always one), each by the nearer of its two readings, as one (`asOne`)
 *   a memory   what it has, as one: its entries, and the regions it was made in or found helpful in (`RegionSmells`). So
 *              holding more neither lifts a memory nor sinks it, and one with a single entry and no region is as near as
 *              that entry
 */

import { READING_PARTS, SMELLS, type StateAsked } from "../shared/state-readings.ts";
import type { Store } from "../store/store.ts";
import { type RegionSmells, rankOrder, type Scored } from "./rank.ts";
import { decode, rows, rowsIn, type Thing } from "./reads.ts";

export type { StateAsked };

/** A text's unit vector, by the embedder's model. */
export type Embedded = Readonly<{ model: string; vector: Float32Array }>;

/** What the curation is asked with: the things to start from, where it is given any (each is a root), and whether it
 * starts from those alone or from the top of the store's list too; one text, embedded (what the thinker just said it is
 * doing, or the words it recalls by); and the state read at the checkpoint or the recall. */
export type Asked = Readonly<{
  starts: readonly Thing[];
  startsAlone: boolean;
  text: Embedded | null;
  state: StateAsked | null;
}>;

// -- where a look starts ---------------------------------------------------------------------------------------------

/** How many roots a look takes from its list. */
const ROOTS = 15;

/** The roots a look takes for itself: the top of one list of every memory and entry there is a score for, none of them
 * the thinker's most recent work (`recentWork`, those regions' memories), which is still in front of it and would come
 * first every time. (What was learned in that work has no score: `smells`.) */
export const rootsAmong = (things: Iterable<Scored>, recentWork: ReadonlySet<string>): Thing[] =>
  rankOrder([...things].filter((one) => one.near !== null && !recentWork.has(one.id)))
    .slice(0, ROOTS)
    .map(({ is, id }) => ({ is, id }));

/** The memories a view may show, in the store's order. */
export const visibleMemories = (db: Store): string[] =>
  rows<{ id: string }>(db, "SELECT id FROM memories WHERE visible = 1 ORDER BY rowid").map((row) => row.id);

// -- smells ----------------------------------------------------------------------------------------------------------

/** By `recent`, how much an older region counts against the one after it. */
const OLDER = 0.9;
/** How much a region's smell counts beside an entry's, in any memory but an experience. */
const REGION_BESIDE_ENTRIES = 0.5;

/** How near each memory is, and each entry, by their ids; one with no smell is not there. */
export type Nearness = Readonly<{
  memories: ReadonlyMap<string, number>;
  entries: ReadonlyMap<string, number>;
  /** the memories, experiences aside, with nothing but a region's smell to go by */
  byRegionAlone: ReadonlySet<string>;
}>;
const NOTHING_NEAR: Nearness = { memories: new Map(), entries: new Map(), byRegionAlone: new Set() };

/** A region's smell, by what the readings are read over (`SmellSettings.asking`): its blocks' own stretches, results
 * and all, or their prose. */
const REGION_PARTS = { context: ["state-context"], prose: ["state-prose"] } as const;

/** How near each of these memories, and each entry in them, is to the state. `recentWork`: the regions still in front
 * of the thinker; what was read in them counts for nothing, here or in a memory of something else. */
export function smells(
  db: Store,
  memories: readonly string[],
  state: StateAsked | null,
  recentWork: ReadonlySet<string>,
  regionSmells: RegionSmells,
): Nearness {
  const now = state?.near ?? null;
  if (state === null || now === null) {
    return NOTHING_NEAR;
  }
  const recent = stretchesOf(db, recentWork, ["own"]);
  const passedOver = new Set([...recent.values()].flat());
  const regions = stretchesOf(db, memories, ["own", "made", "kept"], passedOver);
  const moments = momentsOf(db, memories, passedOver);

  const pieces = decoded(
    rowsIn<Read>(
      db,
      [...regions.values()].flat().map(String),
      (m) => `SELECT sniff_id AS of, id, dim, vector FROM readings WHERE sniff_id IN (${m})
        AND part IN (${quoted(REGION_PARTS[SMELLS.asking])}) AND model = ? AND piece > 0`,
      state.model,
    ),
    now.length,
  );
  if (pieces.length === 0) {
    return NOTHING_NEAR;
  }
  const readings = decoded(
    rowsIn<Read>(
      db,
      // (a sniff's row id, bound as text: the column's affinity makes a number of it)
      [...moments.values()].flatMap((entries) => [...entries.values()].flat()).map(String),
      (m) => `SELECT sniff_id AS of, id, dim, vector FROM readings WHERE sniff_id IN (${m})
        AND part IN (${quoted([READING_PARTS.narrow, READING_PARTS.wide])}) AND model = ? AND piece = 0`,
      state.model,
    ),
    now.length,
  );

  // what every reading has in common is taken off both sides
  const mean = meanOf(pieces, now.length);
  const ask = Float64Array.from(mean, (m, i) => (now[i] ?? 0) - m);
  const near = new Map<number, number>();
  for (const { of, vector } of [...pieces, ...readings]) {
    near.set(of, Math.max(near.get(of) ?? Number.NEGATIVE_INFINITY, likeness(ask, vector, mean)));
  }
  const nearOf = (sniffs: readonly number[]): number[] => sniffs.flatMap((id) => near.get(id) ?? []);

  const ofMemories = new Map<string, number>();
  const ofEntries = new Map<string, number>();
  const byRegionAlone = new Set<string>();
  const experiences = stretchesOf(db, memories, ["own"]);
  for (const memory of memories) {
    const entries = [...(moments.get(memory) ?? [])].flatMap(([entry, its]) => {
      const score = asOne(nearOf(its));
      if (score === null) {
        return [];
      }
      ofEntries.set(entry, score);
      return [score];
    });
    // (a region's smell is of all that went on in it: an experience's own, and for any other memory only where it was)
    const around = counted(nearOf(regions.get(memory) ?? []), regionSmells);
    const isExperience = experiences.has(memory);
    const score = asOne([...entries, ...around], (at) =>
      at < entries.length || isExperience ? 1 : REGION_BESIDE_ENTRIES,
    );
    if (score !== null) {
      ofMemories.set(memory, score);
      if (entries.length === 0 && !isExperience) {
        byRegionAlone.add(memory);
      }
    }
  }
  return { memories: ofMemories, entries: ofEntries, byRegionAlone };
}

/** What a memory's regions, the newest first, are counted as beside its entries. */
function counted(regions: readonly number[], how: RegionSmells): readonly number[] {
  if (how === "each") {
    return regions;
  }
  const one = asOne(regions, how === "recent" ? (at) => OLDER ** at : undefined);
  return one === null ? [] : [one];
}

/**
 * One nearness for a set of them, by push and pull: the cube root of the average of their cubes. Cubed, what is near
 * counts for much, what is far off takes much away, and what is neither hardly counts; so a memory that holds much is not
 * watered down by all in it that has nothing to do with now, and, being an average, it does not grow with how much it
 * holds. One alone comes to itself. (null: there are none.)
 */
function asOne(of: readonly number[], weightAt: (at: number) => number = () => 1): number | null {
  if (of.length === 0) {
    return null;
  }
  const all = of.reduce((sum, _, at) => sum + weightAt(at), 0);
  return Math.cbrt(of.reduce((sum, one, at) => sum + weightAt(at) * one ** 3, 0) / all);
}

/** The regions' stretches each memory carries for one of these reasons (`how`), the newest first, but for those `passedOver`. */
function stretchesOf(
  db: Store,
  memories: Iterable<string>,
  reasons: readonly string[],
  passedOver: ReadonlySet<number> = new Set(),
): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const { memory, sniff, how } of rowsIn<{ memory: string; sniff: number; how: string }>(
    db,
    memories,
    (m) =>
      `SELECT memory_id AS memory, sniff_id AS sniff, how FROM smells WHERE memory_id IN (${m}) ORDER BY sniff_id DESC`,
  )) {
    if (!passedOver.has(sniff) && how.split(" ").some((one) => reasons.includes(one))) {
      out.set(memory, [...(out.get(memory) ?? []), sniff]);
    }
  }
  return out;
}

/** The moments each entry in each memory carries, but for those in a stretch `passedOver`. An entry forgotten in a memory
 * counts for nothing there. */
function momentsOf(
  db: Store,
  memories: readonly string[],
  passedOver: ReadonlySet<number>,
): Map<string, Map<string, number[]>> {
  const out = new Map<string, Map<string, number[]>>();
  for (const { memory, entry, moment, within } of rowsIn<{
    memory: string;
    entry: string;
    moment: number;
    within: number;
  }>(
    db,
    memories,
    (
      m,
    ) => `SELECT DISTINCT held.from_id AS memory, held.to_id AS entry, moment.id AS moment, moment.within FROM links held
        JOIN smells ON smells.entry_id = held.to_id
        JOIN sniffs moment ON moment.id = smells.sniff_id AND moment.within IS NOT NULL
      WHERE held.from_id IN (${m}) AND held.residence = 1 AND held.forgetting IS NULL`,
  )) {
    if (!passedOver.has(within)) {
      const entries = out.get(memory) ?? new Map<string, number[]>();
      out.set(memory, entries.set(entry, [...(entries.get(entry) ?? []), moment]));
    }
  }
  return out;
}

const quoted = (words: readonly string[]): string => words.map((word) => `'${word}'`).join(", ");

type Read = { of: number; id: number; dim: number; vector: Uint8Array };

/** A vector the state reader gave, and the sniff it is of. */
type Vector = Readonly<{ of: number; vector: Float32Array }>;

/** The readings' vectors, those as long as the one asked with, in the order they were stored. */
const decoded = (found: readonly Read[], length: number): Vector[] =>
  found
    .toSorted((a, b) => a.id - b.id)
    .flatMap((row) => {
      const vector = decode(row.vector, row.dim);
      return vector === null || vector.length !== length ? [] : [{ of: row.of, vector }];
    });

function meanOf(vectors: readonly Vector[], dim: number): Float64Array {
  const mean = new Float64Array(dim);
  for (const { vector } of vectors) {
    for (let i = 0; i < dim; i++) {
      mean[i] = (mean[i] ?? 0) + (vector[i] ?? 0) / vectors.length;
    }
  }
  return mean;
}

/** The cosine of `ask` and a vector with the mean taken off it (`ask` has it off already). Every memory's every
 * reading goes through here, so it is one plain loop. */
function likeness(ask: Float64Array, vector: Float32Array, mean: Float64Array): number {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < ask.length; i++) {
    const a = ask[i] ?? 0;
    const b = (vector[i] ?? 0) - (mean[i] ?? 0);
    dot += a * b;
    aa += a * a;
    bb += b * b;
  }
  return aa > 0 && bb > 0 ? dot / Math.sqrt(aa * bb) : 0;
}
