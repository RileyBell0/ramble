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
import { askInto, likenessesInto, sizeOffAt } from "./likeness.ts";
import { type RegionSmells, rankOrder, type Scored } from "./rank.ts";
import { eachRowIn, rows, rowsIn, type Thing } from "./reads.ts";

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
  return smellsBy(db, memories, state.model, now.length, recentWork, regionSmells)(now);
}

/**
 * What the store holds to score a state against, read once (`readingsOf`): which stretches and moments each memory
 * and entry carries, and every reading of them, its vector and its size.
 */
export type Readings = Readonly<{
  memories: readonly string[];
  regions: ReadonlyMap<string, readonly number[]>;
  moments: ReadonlyMap<string, ReadonlyMap<string, readonly number[]>>;
  experiences: ReadonlyMap<string, readonly number[]>;
  /** the sniff each reading is of, in the order their vectors lie */
  of: readonly number[];
  /** the readings' vectors end to end, each as long as `mean` */
  vectors: Float32Array;
  /** each reading's size squared, with the mean off it: it does not change with the state, so it is measured once */
  sizes: Float64Array;
  /** what every reading has in common: the mean of the regions' stretches */
  mean: Float64Array;
  regionSmells: RegionSmells;
}>;

/**
 * States scored one after another against the same readings. `begin` starts on a state, once the last is finished;
 * `finish` waits for it and hands back what makes its nearness, so that the next can be begun before that is made.
 * What `finish` handed back is used before the next `finish`.
 */
export type Scorer = Readonly<{
  begin(now: Float32Array): void;
  finish(): () => Nearness;
  close(): void;
}>;

/** How states are scored: where the readings' vectors are put (`floats`: an array of so many), and the scorer over
 * them. `heed` is called between the parts of a long scoring of many states and once a state: where the work is done
 * apart from the run it says the work is still going on, and throws if it has been told to stop. */
export type Scoring = Readonly<{
  floats: (length: number) => Float32Array;
  over: (readings: Readings) => Scorer;
  heed: () => void;
}>;

/** Each state scored where it is asked for, one reading after another. */
export const ON_THIS_THREAD: Scoring = {
  heed: () => {},
  floats: (length) => new Float32Array(length),
  over: (readings) => {
    const count = readings.of.length;
    const ask = new Float64Array(readings.mean.length);
    // (two rows, used turn about: what one state came to is still read after the next is begun)
    const near = new Float64Array(2 * count);
    let row = 1;
    return {
      begin(now) {
        row = 1 - row;
        const aa = askInto(ask, now, readings.mean);
        likenessesInto(near, row * count, ask, aa, readings.vectors, readings.sizes, readings.mean, 0, count);
      },
      finish() {
        const at = row * count;
        return () => scoredFrom(readings, near, at);
      },
      close() {},
    };
  },
};

/** `smells` for many states of one reader's model, each `length` long, over the store as it stands: what the store
 * holds is read once, and each state is then scored against it. */
export function smellsBy(
  db: Store,
  memories: readonly string[],
  model: string,
  length: number,
  recentWork: ReadonlySet<string>,
  regionSmells: RegionSmells,
): (now: Float32Array) => Nearness {
  const readings = readingsOf(db, memories, model, length, recentWork, regionSmells, ON_THIS_THREAD.floats);
  if (readings === null) {
    return () => NOTHING_NEAR;
  }
  const scorer = ON_THIS_THREAD.over(readings);
  return (now) => {
    scorer.begin(now);
    return scorer.finish()();
  };
}

/** What the store holds to score states of one reader's model against, each `length` long (null: no region has a
 * reading of that model and length, so nothing is near anything). */
export function readingsOf(
  db: Store,
  memories: readonly string[],
  model: string,
  length: number,
  recentWork: ReadonlySet<string>,
  regionSmells: RegionSmells,
  floats: Scoring["floats"],
): Readings | null {
  const recent = stretchesOf(db, recentWork, ["own"]);
  const passedOver = new Set([...recent.values()].flat());
  const regions = stretchesOf(db, memories, ["own", "made", "kept"], passedOver);
  const moments = momentsOf(db, memories, passedOver);

  // (which readings there are is read first, without their vectors, and each vector is then copied to its place as
  // it is read: the vectors are hundreds of megabytes on a long run's store, and are never held twice)
  const ofRegions = {
    of: [...regions.values()].flat().map(String),
    where: `part IN (${quoted(REGION_PARTS[SMELLS.asking])}) AND model = ? AND piece > 0`,
  };
  const ofMoments = {
    // (a sniff's row id, bound as text: the column's affinity makes a number of it)
    of: [...moments.values()].flatMap((entries) => [...entries.values()].flat()).map(String),
    where: `part IN (${quoted([READING_PARTS.narrow, READING_PARTS.wide])}) AND model = ? AND piece = 0`,
  };
  const storedOf = ({ of, where }: typeof ofRegions): Read[] =>
    stored(
      rowsIn<Read>(
        db,
        of,
        (m) =>
          `SELECT sniff_id AS of, id, dim, length(vector) AS bytes FROM readings WHERE sniff_id IN (${m}) AND ${where}`,
        model,
      ),
      length,
    );
  const pieces = storedOf(ofRegions);
  if (pieces.length === 0) {
    return null;
  }
  const all = [...pieces, ...storedOf(ofMoments)];
  const at = new Map(all.map((one, r) => [one.id, r] as const));
  const vectors = floats(all.length * length);
  let copied = 0;
  for (const { of, where } of [ofRegions, ofMoments]) {
    eachRowIn<{ id: number; vector: Uint8Array }>(
      db,
      of,
      (m) => `SELECT id, vector FROM readings WHERE sniff_id IN (${m}) AND ${where}`,
      ({ id, vector }) => {
        const r = at.get(id);
        // (each row's bytes are let go of once copied, but are not given back until the next collection, which the
        // reading of big rows does not bring on by itself; without this the vectors are held twice over after all)
        copied += 1;
        if (copied % COLLECT_EVERY === 0) {
          Bun.gc(true);
        }
        if (r !== undefined && vector.length === length * 4) {
          // (the store's bytes are little-endian float32s: read where they lie, or from a copy where they lie off a
          // number's boundary)
          const bytes = vector.byteOffset % 4 === 0 ? vector : vector.slice();
          vectors.set(new Float32Array(bytes.buffer, bytes.byteOffset, length), r * length);
        }
      },
      model,
    );
  }
  const mean = new Float64Array(length);
  for (let r = 0; r < pieces.length; r++) {
    for (let i = 0; i < length; i++) {
      mean[i] = (mean[i] ?? 0) + (vectors[r * length + i] ?? 0) / pieces.length;
    }
  }
  return {
    memories,
    regions,
    moments,
    experiences: stretchesOf(db, memories, ["own"]),
    of: all.map((one) => one.of),
    vectors,
    sizes: Float64Array.from(all, (_, r) => sizeOffAt(vectors, r * length, mean)),
    mean,
    regionSmells,
  };
}

/** What is near, from each reading's likeness to one state (`near`, from `nearAt` on, in the readings' order). */
export function scoredFrom(
  { memories, regions, moments, experiences, of, regionSmells }: Readings,
  likeness: Float64Array,
  nearAt: number,
): Nearness {
  const near = new Map<number, number>();
  for (const [r, sniff] of of.entries()) {
    near.set(sniff, Math.max(near.get(sniff) ?? Number.NEGATIVE_INFINITY, likeness[nearAt + r] ?? 0));
  }
  const nearOf = (sniffs: readonly number[]): number[] => sniffs.flatMap((id) => near.get(id) ?? []);

  const ofMemories = new Map<string, number>();
  const ofEntries = new Map<string, number>();
  const byRegionAlone = new Set<string>();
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

/**
 * The entries of the work in front of the thinker (`recentWork`, those regions' memories): an entry every moment of
 * which lies in a stretch of that work, whoever holds it. All it is placed by is work the thinker still has before it, so
 * nothing it carries is scored until that work has left, and the crowd sets it aside with that work's memories. An
 * entry with a moment anywhere else is not one of them: it is scored by that moment, as any entry is. (An entry does
 * not say which region it was learned in; the stretches its moments lie in do. One with no moment has no smell at
 * any time, and is not among these.)
 */
export function entriesInFront(db: Store, recentWork: ReadonlySet<string>): string[] {
  const stretches = new Set([...stretchesOf(db, recentWork, ["own"]).values()].flat());
  const met = rowsIn<{ entry: string }>(
    db,
    [...stretches].map(String),
    (m) => `SELECT DISTINCT smells.entry_id AS entry FROM sniffs moment
        JOIN smells ON smells.sniff_id = moment.id AND smells.entry_id IS NOT NULL
      WHERE moment.within IN (${m})`,
  ).map((row) => row.entry);
  const elsewhere = new Map<string, boolean>();
  for (const { entry, within } of rowsIn<{ entry: string; within: number }>(
    db,
    met,
    (m) => `SELECT DISTINCT smells.entry_id AS entry, moment.within FROM smells
        JOIN sniffs moment ON moment.id = smells.sniff_id AND moment.within IS NOT NULL
      WHERE smells.entry_id IN (${m})`,
  )) {
    elsewhere.set(entry, (elsewhere.get(entry) ?? false) || !stretches.has(within));
  }
  return [...elsewhere].flatMap(([entry, has]) => (has ? [] : [entry]));
}

const quoted = (words: readonly string[]): string => words.map((word) => `'${word}'`).join(", ");

/** While the readings' vectors are read, memory let go of is collected after every so many of them: some tens of
 * megabytes at the length a reader's vectors are. */
const COLLECT_EVERY = 2048;

type Read = { of: number; id: number; dim: number; bytes: number };

/** The readings as long as the one asked with, in the order they were stored. */
const stored = (found: readonly Read[], length: number): Read[] =>
  found.filter((row) => row.dim === length && row.bytes === length * 4).toSorted((a, b) => a.id - b.id);
