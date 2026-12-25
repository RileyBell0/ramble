/**
 * The roots: the store's memories put in order by how near each is to what the curation is asked with, the best first.
 *
 *   by meaning   three lists, one for each kind of vector a memory has: what it holds, what it may help with, its whole
 *                text
 *   by state     two, one for each reading of the thinker's state (`shared/state-readings.ts`): the near and the far.
 *                Every memory in the store is scored by its own smell, which is of what it holds (`smellOf`)
 */

import { cosine } from "../lib/vectors.ts";
import {
  READING_PARTS,
  type ReadingKind,
  SMELLS,
  type SmellSettings,
  type StateAsked,
} from "../shared/state-readings.ts";
import { inMemorySql } from "../store/rules.ts";
import type { Store } from "../store/store.ts";
import { decode, type Reads, rows, rowsIn } from "./reads.ts";

export type { StateAsked };

/** A text's unit vector, by the embedder's model. */
export type Embedded = Readonly<{ model: string; vector: Float32Array }>;

/** What the curation is asked with: the memories to start from, where it is given any (each is walked from, whatever
 * else is); one text, embedded (what the thinker just said it is doing, or the words it recalls by); and the state read
 * at the checkpoint or the recall. */
export type Asked = Readonly<{
  starts: readonly string[];
  text: Embedded | null;
  state: StateAsked | null;
}>;

/** The list of the memories a curation is given to start from. */
export const GIVEN = "given";

/** One memory a list names, at its place (1 the first). */
export type RootEntry = Readonly<{ id: string; score: number; rank: number }>;

/** The state's lists, by the reading asked with. */
export const NEAR_LIST = "state.near.memories";
export const FAR_LIST = "state.far.memories";

/** A region's smell, by what the readings are read over (`SmellSettings.asking`): its blocks' own stretches, results
 * and all, or their prose. */
const STATE_PARTS = { context: ["state-context"], prose: ["state-prose"] } as const;
const MEANING: readonly Readonly<{ root: string; of: string }>[] = [
  { root: "meaning.holds", of: "holds" },
  { root: "meaning.helps", of: "helps" },
  { root: "meaning.whole", of: "whole" },
];

type Scored = Readonly<{ id: string; score: number }>;

/**
 * Every root list the curation walks from, by its name. `near`: every memory's nearness to the state now
 * (`stateNearness`), which its near list is in the order of. `inView`: the records the thinking has in front of it
 * already (its recent history's and its own regions still in context), which the state's lists pass over: the state now
 * is nearest the work just before it, which is in view and would otherwise take the first places.
 */
export function rootLists(
  db: Store,
  reads: Reads,
  asked: Asked,
  near: ReadonlyMap<string, number>,
  inView: ReadonlySet<string> = new Set(),
  s: SmellSettings = SMELLS,
): Map<string, RootEntry[]> {
  const out = new Map<string, RootEntry[]>();
  if (asked.starts.length > 0) {
    out.set(
      GIVEN,
      asked.starts.map((id, at) => ({ id, score: 1, rank: at + 1 })),
    );
  }
  if (asked.text !== null) {
    for (const { root, of } of MEANING) {
      out.set(root, finished(reads, meaningList(db, asked.text.model, of, asked.text.vector)));
    }
  }
  if (asked.state?.near) {
    out.set(NEAR_LIST, finished(reads, memoriesBySmell(near, inView)));
  }
  if (asked.state?.far) {
    out.set(FAR_LIST, finished(reads, memoriesBySmell(farNearness(db, asked.state, inView, s), inView)));
  }
  return out;
}

/** The memories by how like what they hold (`of`) is to the vector asked with, every vector of that kind compared. */
function meaningList(db: Store, model: string, of: string, vector: ArrayLike<number>): Scored[] {
  const stored = rows<{ id: string; written: number | null; dim: number; vector: Uint8Array }>(
    db,
    `SELECT memory_id AS id, (SELECT rowid FROM memories WHERE memories.id = embeddings.memory_id) AS written, dim, vector
      FROM embeddings WHERE model = ? AND memory_id IS NOT NULL AND of = ? ORDER BY of, written, id`,
    model,
    of,
  ).flatMap((row) => {
    const v = decode(row.vector, row.dim);
    return v === null ? [] : [{ id: row.id, written: row.written ?? Number.MAX_SAFE_INTEGER, vector: v }];
  });
  const seen = new Set<string>();
  return stored
    .map((one) => ({ id: one.id, written: one.written, score: cosine(vector, one.vector) }))
    .toSorted((a, b) => b.score - a.score || a.written - b.written)
    .filter((one) => !seen.has(one.id) && seen.add(one.id) !== undefined)
    .map((one) => ({ id: one.id, score: one.score }));
}

/** A list as the walks read it: each memory the store may show, once, placed. */
function finished(reads: Reads, scored: readonly Scored[]): RootEntry[] {
  const once = new Map(scored.filter((one) => reads.visible(one.id)).map((one) => [one.id, one]));
  return [...once.values()].map((one, at) => ({ ...one, rank: at + 1 }));
}

/** Each memory's nearness to the state asked with (its near reading: the ranking keeps one state measure).
 * A memory smells of what it holds: its best over the own readings of the entries in it, each taken at the moment the
 * entry was learned (narrow and wide), and over the regions the memory itself is tied to (the one it was made in, those
 * it was linked or found helpful in, and its own, a region's), the mean of the regions' pieces taken off both. An entry
 * found helpful or linked in a later region brings that region too, and an entry with no reading of its own the region
 * it was learned in. Every tie counts, however old. `more`: memories scored too against the same mean, which theirs do
 * not move (those held over from the last view, so that holding one over changes no other's nearness). */
export function stateNearness(
  db: Store,
  memories: readonly string[],
  asked: StateAsked,
  more: readonly string[] = [],
  /** the records in view already, which count for no memory's nearness (as the state list passes over them) */
  inView: ReadonlySet<string> = new Set(),
  s: SmellSettings = SMELLS,
): Map<string, number> {
  return smellOf(db, memories, asked, "near", more, inView, s);
}

/** Every memory's nearness to the far reading asked with, those in view left out. */
const farNearness = (
  db: Store,
  asked: StateAsked,
  inView: ReadonlySet<string>,
  s: SmellSettings,
): Map<string, number> =>
  smellOf(
    db,
    visibleMemories(db).filter((id) => !inView.has(id)),
    asked,
    "far",
    [],
    inView,
    s,
  );

/** The memories a view may show, in the store's order. */
export const visibleMemories = (db: Store): string[] =>
  rows<{ id: string }>(db, "SELECT id FROM memories WHERE visible = 1 ORDER BY rowid").map((row) => row.id);

/**
 * The memories by their own smell, the nearest first. A memory smells of its entries, so the nearest memory is the one
 * holding the nearest entry, and entries need no list of their own. None is left out for its age; a memory in view
 * already is passed over.
 */
const memoriesBySmell = (smells: ReadonlyMap<string, number>, inView: ReadonlySet<string>): Scored[] =>
  [...smells]
    .filter(([id]) => !inView.has(id))
    .toSorted((a, b) => b[1] - a[1])
    .map(([id, score]) => ({ id, score }));

/** A memory's smell against the near reading asked with, or the far one (the far reading against the far readings
 * stored, the stretches' and the moments', where `storedFar` is on): the most like it of the stretches the memory
 * smells of and the moments its entries carry. */
function smellOf(
  db: Store,
  memories: readonly string[],
  asked: StateAsked,
  which: "near" | "far",
  more: readonly string[],
  inView: ReadonlySet<string>,
  s: SmellSettings,
): Map<string, number> {
  const reading = asked[which];
  if (reading === null) {
    return new Map();
  }
  const far = which === "far" && s.storedFar.on;
  const all = [...new Set([...memories, ...more])];
  const seen = stretchesSeen(db, inView);
  const stretches = stretchesOf(db, all, seen);
  const moments = momentsOf(db, all, asked.model, far ? ["far"] : ["narrow", "wide"], seen);

  const readings = decoded(
    rowsIn<Read>(
      db,
      // (a reading's row id, bound as text: the column's affinity makes a number of it)
      [...moments.values()].flat().map(String),
      (m) => `SELECT id AS of, id, dim, vector FROM readings WHERE id IN (${m})`,
    ),
  ).filter((one) => one.vector.length === reading.length);
  const parts = far ? [READING_PARTS.far] : STATE_PARTS[s.asking];
  const pieces = decoded(
    rowsIn<Read>(
      db,
      [...stretches.values()].flat().map(String),
      (m) => `SELECT sniff_id AS of, id, dim, vector FROM readings WHERE sniff_id IN (${m})
        AND part IN (${quoted(parts)}) AND model = ? AND ${far ? "piece = 0" : "piece > 0"}`,
      asked.model,
    ),
  ).filter((one) => one.vector.length === reading.length);
  if (pieces.length === 0 && readings.length === 0) {
    return new Map();
  }

  // what every vector has in common is taken off both sides: the mean of the stretches' pieces (none read: of the
  // entries' readings)
  const own = new Set(memories.flatMap((memory) => stretches.get(memory) ?? []));
  const ofOwn = pieces.filter((one) => own.has(one.of));
  const mean = meanOf(pieces.length === 0 ? readings : ofOwn.length === 0 ? pieces : ofOwn, reading.length);
  const ask = Float64Array.from(mean, (m, i) => (reading[i] ?? 0) - m);
  const best = (vectors: readonly Vector[]): Map<number, number> => {
    const out = new Map<number, number>();
    for (const { of, vector } of vectors) {
      out.set(of, Math.max(out.get(of) ?? Number.NEGATIVE_INFINITY, likeness(ask, vector, mean)));
    }
    return out;
  };
  const byStretch = best(pieces);
  const byMoment = best(readings);

  const out = new Map<string, number>();
  for (const memory of all) {
    const nearest = Math.max(
      ...(stretches.get(memory) ?? []).map((sniff) => byStretch.get(sniff) ?? Number.NEGATIVE_INFINITY),
      ...(moments.get(memory) ?? []).map((id) => byMoment.get(id) ?? Number.NEGATIVE_INFINITY),
    );
    if (Number.isFinite(nearest)) {
      out.set(memory, nearest);
    }
  }
  return out;
}

/** The stretches of the regions in view already: nothing read in one counts for any memory. */
const stretchesSeen = (db: Store, inView: ReadonlySet<string>): ReadonlySet<number> =>
  new Set(
    rowsIn<{ sniff: number }>(
      db,
      inView,
      (m) => `SELECT sniff_id AS sniff FROM smells WHERE memory_id IN (${m}) AND how = 'own'`,
    ).map((row) => row.sniff),
  );

/** The stretches each memory smells of: those it carries itself, and those its entries carry for more than being
 * learned there (an entry with no moment of its own: the one it was learned in too). */
function stretchesOf(db: Store, memories: readonly string[], seen: ReadonlySet<number>): Map<string, number[]> {
  const carried = rowsIn<{ memory: string; sniff: number }>(
    db,
    memories,
    (m) => `SELECT memory_id AS memory, sniff_id AS sniff FROM smells WHERE memory_id IN (${m})`,
  );
  const byEntries = rowsIn<{ memory: string; sniff: number }>(
    db,
    memories,
    (m) => `SELECT DISTINCT ml.from_id AS memory, s.sniff_id AS sniff FROM links ml
        JOIN smells s ON s.entry_id = ml.to_id
        JOIN sniffs stretch ON stretch.id = s.sniff_id AND stretch.within IS NULL
      WHERE ml.from_id IN (${m}) AND ml.residence = 1 AND ${inMemorySql("ml")}
        AND (s.how <> 'learned' OR NOT EXISTS
          (SELECT 1 FROM smells own JOIN sniffs moment ON moment.id = own.sniff_id
            WHERE own.entry_id = ml.to_id AND moment.within IS NOT NULL))`,
  );
  return gathered(
    [...carried, ...byEntries].filter((row) => !seen.has(row.sniff)).map((row) => [row.memory, row.sniff]),
  );
}

/** The readings of the moments the entries in each memory carry (a reading's row id each; a moment borrowed too). */
function momentsOf(
  db: Store,
  memories: readonly string[],
  model: string,
  kinds: readonly ReadingKind[],
  seen: ReadonlySet<number>,
): Map<string, number[]> {
  const rows = rowsIn<{ memory: string; reading: number; within: number }>(
    db,
    memories,
    (m) => `SELECT DISTINCT ml.from_id AS memory, r.id AS reading, moment.within FROM links ml
        JOIN smells sm ON sm.entry_id = ml.to_id
        JOIN sniffs moment ON moment.id = sm.sniff_id AND moment.within IS NOT NULL
        JOIN readings r ON r.sniff_id = moment.id AND r.piece = 0
          AND r.part IN (${quoted(kinds.map((kind) => READING_PARTS[kind]))})
      WHERE ml.from_id IN (${m}) AND ml.residence = 1 AND ${inMemorySql("ml")} AND r.model = ?`,
    model,
  );
  return gathered(rows.filter((row) => !seen.has(row.within)).map((row) => [row.memory, row.reading]));
}

/** What goes with each memory, together. */
function gathered(pairs: readonly (readonly [string, number])[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const [memory, one] of pairs) {
    const had = out.get(memory);
    if (had === undefined) {
      out.set(memory, [one]);
    } else {
      had.push(one);
    }
  }
  return out;
}

const quoted = (words: readonly string[]): string => words.map((word) => `'${word}'`).join(", ");

type Read = { of: number; id: number; dim: number; vector: Uint8Array };

/** A vector the state reader gave, and what it is of: a stretch's sniff, or a moment's reading. */
type Vector = Readonly<{ of: number; vector: Float32Array }>;

/** The readings' vectors, in the order they were stored. */
const decoded = (found: readonly Read[]): Vector[] =>
  found
    .toSorted((a, b) => a.id - b.id)
    .flatMap((row) => {
      const vector = decode(row.vector, row.dim);
      return vector === null ? [] : [{ of: row.of, vector }];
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
