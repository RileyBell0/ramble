/**
 * What a memory or an entry scores: how near it is to what the look is asked with, and what is added to that.
 *
 * How near is a real distance, never a place in a list: a smell's (`roots.ts`), and for a memory its summary's words' too,
 * the two mixed in fixed shares. What is added are plain numbers for how a thing stands, sized so that one helps a
 * memory stay without making it win outright. The same score chooses where a look starts, which way its walk goes and what
 * is shown at the end.
 */

import { DONE_BY_TO_SQL, GROUPED, HELPED, HOLDS, LEARNED_IN, TIES_SQL, WRITTEN_FROM } from "../store/links.ts";
import { ENTRY_REWRITTEN, ENTRY_WRITTEN, lineRegionSql, regionWroteSql } from "../store/rules.ts";
import { decode, lineRegions, type Reads, rows, rowsIn, type Thing } from "./reads.ts";

/**
 * How the regions a memory was made in or found helpful in go into the average of what it has (`smells`):
 *
 *   each       every one counts as one, like an entry's
 *   together   they are averaged into one number, which counts as one beside the entries
 *   recent     as `together`, by a weighted average, each older one counting a little less
 */
export type RegionSmells = "each" | "together" | "recent";

/** What a look is ranked and fitted by: the size it is fitted to, in tokens; how much of a memory's score is its smell and
 * how much its words; and how its regions' smells are counted. */
export type RankSettings = Readonly<{
  size: number;
  shares: Readonly<{ smell: number; words: number }>;
  regionSmells: RegionSmells;
}>;

/** A view's: at it the words are what the thinker just said it is doing. */
export const RANK_DEFAULTS: RankSettings = { size: 30_000, shares: { smell: 1, words: 1 }, regionSmells: "together" };

/** `s` ranked towards words the thinker gave (a recall, a cue). */
export const towardsWords = (s: RankSettings): RankSettings => ({ ...s, shares: { smell: 1, words: 2 } });

/** A memory or an entry with its score. `near`: how near it is before anything is added (null: nothing to tell by, so it
 * scores as an ordinary one, 0). */
export type Scored = Thing & Readonly<{ near: number | null; score: number }>;

/** The best first; of two that score the same, the one that came first in the list. */
export const rankOrder = (things: readonly Scored[]): Scored[] => things.toSorted((a, b) => b.score - a.score);

// -- how near --------------------------------------------------------------------------------------------------------

/** Closenesses to a text lie nearer together than closenesses to the state do, by about this much: scaled by it, a step
 * of the one is a step of the other. To be measured again if the state reader or the embedder changes. */
const WORDS_SCALE = 2;

/** The shares where a region's smell is all a memory has: every other thing made in that region has the same one, so its
 * words lead. */
export const BY_REGION_ALONE: RankSettings["shares"] = { smell: 1, words: 2 };

/** A memory's nearness by its smell and by its words, mixed; by the one it has where it has only one. */
export function mixed(
  smell: number | undefined,
  words: number | undefined,
  shares: RankSettings["shares"],
): number | null {
  if (smell === undefined || words === undefined) {
    return smell ?? words ?? null;
  }
  return (shares.smell * smell + shares.words * words) / (shares.smell + shares.words);
}

/** How near each of these memories' words are to a text: each of its summary's vectors by its closeness less the ordinary
 * memory's, averaged, on the smell's scale. */
export function wordsNear(
  reads: Reads,
  memories: readonly string[],
  text: Readonly<{ model: string; vector: ArrayLike<number> }>,
): Map<string, number> {
  const vectors = memoryVectors(reads, text.model, memories);
  const asked = unit(text.vector);
  const near = new Map<string, number[]>();
  for (const of of ["holds", "helps", "whole"]) {
    const closeness = [...vectors].flatMap(([id, its]) => {
      const vector = its.get(of);
      return vector === undefined ? [] : [{ id, close: dot(asked, unit(vector)) }];
    });
    const ordinary = averageOf(closeness.map((one) => one.close));
    for (const { id, close } of closeness) {
      near.set(id, [...(near.get(id) ?? []), close - ordinary]);
    }
  }
  return new Map([...near].map(([id, each]) => [id, WORDS_SCALE * averageOf(each)]));
}

const averageOf = (values: readonly number[]): number => values.reduce((sum, one) => sum + one, 0) / values.length;

function unit(vector: ArrayLike<number>): Float64Array {
  const length = Math.sqrt(dot(vector, vector));
  return Float64Array.from(vector, (one) => (length > 0 ? one / length : one));
}

function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += (a[i] ?? 0) * (b[i] ?? 0);
  }
  return sum;
}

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

// -- what is added ---------------------------------------------------------------------------------------------------

/** The last region learned wrote to it, linked to it or found it helpful. */
const MATTERED = 0.06;
/** It was found helpful then: on top of that. */
const HELPFUL = 0.03;
/** It was in the last view. */
const LAST_VIEW = 0.04;
/** It was written to lately: 0.03 where that was just now, half that three regions on, a quarter at sixty. */
const LATELY = 0.06;
/** At the end, where a look's memories are ranked: it is a root, and it is close to one. */
const ROOT = 0.03;
const CLOSE = 0.02;

/** What the last region learned did with memories and entries. */
export type Useful = Readonly<{
  wrote: ReadonlySet<string>;
  linked: ReadonlySet<string>;
  helpedLines: ReadonlySet<string>;
  helpedMemories: ReadonlySet<string>;
}>;

/** What is added to each of these for how it stands, wherever it is chosen: at a look's start, in its walk and at its end.
 * `holding`: each memory with its entries, each entry with itself. `since`: how many regions ago each was written to. */
export function addedTo(
  holding: ReadonlyMap<string, readonly string[]>,
  useful: Useful | null,
  since: ReadonlyMap<string, number>,
  lastView: ReadonlySet<string>,
): Map<string, number> {
  return new Map(
    [...holding].map(([id, entries]) => {
      const helped =
        useful !== null && (useful.helpedMemories.has(id) || entries.some((entry) => useful.helpedLines.has(entry)));
      const mattered = helped || useful?.wrote.has(id) === true || useful?.linked.has(id) === true;
      const ago = since.get(id);
      const added =
        (mattered ? MATTERED : 0) +
        (helped ? HELPFUL : 0) +
        (ago === undefined ? 0 : LATELY / (2 + Math.log2(1 + ago))) +
        (lastView.has(id) ? LAST_VIEW : 0);
      return [id, added];
    }),
  );
}

/** What is added at the end to a memory `steps` memories away from a root (0: it is one). */
export const addedNearRoot = (steps: number): number => (steps === 0 ? ROOT : 0) + CLOSE / (1 + steps);

/**
 * How many regions ago each of these was last written to, counted as how many regions began after: the newest region an
 * entry of it was learned in (for one the dreamer wrote, those its originals were), or, with `dreamersChanges`, the newest
 * time the dreamer wrote or reworded one. Being looked over is not a change.
 */
export function regionsSince(
  reads: Reads,
  holding: ReadonlyMap<string, readonly string[]>,
  dreamersChanges: boolean,
): Map<string, number> {
  const { db } = reads;
  const entries = [...new Set([...holding.values()].flat())];
  const learnedIn = lineRegions(db, entries);
  const originals = writtenRegions(
    reads,
    entries.filter((id) => (learnedIn.get(id) ?? null) === null),
  );
  const changed = dreamersChanges
    ? rowsIn<{ id: string; at: number }>(
        db,
        entries,
        (m) => `SELECT entry_id AS id, max(at) AS at FROM events
          WHERE entry_id IN (${m}) AND kind IN ('${ENTRY_WRITTEN}', '${ENTRY_REWRITTEN}') GROUP BY entry_id`,
      )
    : [];
  const regions = rows<{ id: string; began: number }>(
    db,
    "SELECT id, started_at AS began FROM memories WHERE experience = 1 ORDER BY region_number DESC",
  );
  const sinceRegion = new Map(regions.map((one, at) => [one.id, at]));
  const sinceChange = new Map(changed.map(({ id, at }) => [id, regions.filter((one) => one.began > at).length]));
  return new Map(
    [...holding].flatMap(([id, its]): [string, number][] => {
      const all = its.flatMap((entry) => {
        const region = learnedIn.get(entry) ?? null;
        const from = region === null ? (originals.get(entry) ?? []) : [region];
        return [...from.map((one) => sinceRegion.get(one)), sinceChange.get(entry)].filter((one) => one !== undefined);
      });
      return all.length === 0 ? [] : [[id, Math.min(...all)]];
    }),
  );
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
