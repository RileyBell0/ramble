/**
 * The store's one rules for reading what its rows mean, as SQL every reader takes, so every view reads a memory, an
 * entry and a link the same way. Text only; each fragment is bounded by the rows it starts from.
 *
 * What a memory is, told from its fields: a learned region's (an experience) is an `experience`; a source's has a
 * `met_as`; a grouping is not `visible`; any other is one the dreamer made or the filing step began. Its `kind`
 * attribute is a word for a model, which the dreamer may change, and nothing here reads it to tell one from another.
 */

import { FORGET_LOOKS, LEARNED_IN, OPENED, WRITTEN_FROM } from "./links.ts";
import type { Store } from "./store.ts";

// -- events that are history ------------------------------------------------------------------------------------------

export const MEMORY_DELETED = "memory deleted";
/** The log's kind for the dreamer's merge: written on the memory kept, its note's `merged` the ids merged away. */
export const MEMORIES_MERGED = "memories merged";
export const MEMORY_RENAMED = "memory renamed";
/** The log's kinds for an entry the dreamer wrote, and for one whose words it changed. */
export const ENTRY_WRITTEN = "written";
export const ENTRY_REWRITTEN = "entry rewritten";

// -- what a memory is -------------------------------------------------------------------------------------------------

/** SQL: 1 where the memory `alias` names is one the dreamer made: neither a region's nor a source's. */
export const isDreamersSql = (alias: string): string =>
  `(${alias}.created_by = 'dreamer' AND ${alias}.experience = 0 AND ${alias}.met_as IS NULL)`;

/** The kind of a file's memory: the one kind given a `path`. */
export const FILE = "file";
/** The kind of a learned region's memory. */
export const EXPERIENCE = "experience";
/** The kind of a grouping: a memory that is not visible, which a walk passes through. */
export const GROUPING = "grouping";

/** What brought a source, as the code met it (`memories.met_as`): its node's kind, the kind's own name ("" for most)
 * and its value, how its memory is found again. A file by its path (`file||notes/a.md`); any other by its call as made
 * or its message (`search||message 4f2a`). A kind and its name hold no `|`; the value may. */
export function metAs(kind: string, value: string, tag = ""): string {
  return `${kind}|${tag}|${value}`;
}

/** What a source's memory is kept under, read back. */
export function metAsOf(met: string): { kind: string; tag: string; value: string } {
  const [kind = "", tag = "", ...value] = met.split("|");
  return { kind, tag, value: value.join("|") };
}

/** The attributes of a memory every memory may carry for itself; any other on a source's memory identifies it. */
const OWN_ATTRIBUTES: ReadonlySet<string> = new Set(["kind", "name", "about"]);

/** A row's attributes, read: each name and its value as text, in the order kept. */
export function attributesOf(json: string): [string, string][] {
  const value: unknown = JSON.parse(json);
  return typeof value === "object" && value !== null
    ? Object.entries(value).flatMap(([name, one]): [string, string][] => (typeof one === "string" ? [[name, one]] : []))
    : [];
}

/** What identifies a source's memory among its attributes: all but its own (`kind`, `name`, `about`), and a file's
 * `path`. */
export function identifiedBy(attributes: readonly (readonly [string, string])[], file: boolean): [string, string][] {
  return attributes.flatMap(([name, value]): [string, string][] =>
    OWN_ATTRIBUTES.has(name) || (file && name === "path") ? [] : [[name, value]],
  );
}

// -- a region's place in its stretch ----------------------------------------------------------------------------------

/** SQL: the region just before or just after the region `alias` names, in the store's one sequence; NULL where none. */
export function regionNeighbourSql(alias: string, side: "before" | "after"): string {
  const pick = side === "before" ? "MAX(near.region_number)" : "MIN(near.region_number)";
  const cmp = side === "before" ? "<" : ">";
  return `(SELECT beside.id FROM memories beside
    WHERE beside.region_number = (SELECT ${pick} FROM memories near WHERE near.region_number ${cmp} ${alias}.region_number)
    LIMIT 1)`;
}

// -- an entry's place in a memory: its residence link -----------------------------------------------------------------
// One number on the place says who still sees the entry there (`links.forgetting`): null, everyone; above 0, the
// dreamer alone, which forgot it there and counts its looks down; 0, no one.

/** The word the dreamer's `fade_entry` forgets an entry by, and the one that puts it back. */
export const FORGOTTEN = "forgotten";
export const NO_FADE = "none";
export const FADED = "faded";
export const FADE_DEGREES: readonly string[] = [FORGOTTEN, NO_FADE];

/** SQL: the entry of the residence link `alias` names is forgotten in its memory, and still in the dreamer's sight. */
export const forgottenSql = (alias: string): string => `(${alias}.forgetting > 0)`;
/** SQL: the entry of the residence link `alias` names counts as in its memory, forgotten there or not. */
export const inMemorySql = (alias: string): string => `(${alias}.forgetting IS NULL OR ${alias}.forgetting > 0)`;
/** SQL: the entry of the residence link `alias` names counts as in its memory for the dreamer (`inMemorySql`). */
export const dreamerHeldSql = inMemorySql;

/** Something was done to the link (an event names it): an entry forgotten there starts its countdown again. */
export function startsWaiting(db: Store, link: string): void {
  db.query("UPDATE links SET forgetting = ? WHERE id = ? AND forgetting > 0").run(FORGET_LOOKS, link);
}

// -- the region an entry was learned in, its time and its place in a memory -------------------------------------------
// An entry the dreamer wrote (a gist, written from entries that stay in force) has no region of its own, and is dated
// as itself.

/** The kinds only a source's first reading writes (its description). */
export const FIRST_LOOK_KINDS = ["what it is", "good for"];

/** SQL: the kind of the entry `alias` names. */
export const entryKindSql = (alias: string): string => `json_extract(${alias}.attributes, '$.kind')`;

/** SQL: 1 where the entry `alias` names is one learning wrote that `learnedInRegion` keeps out of its region. */
function firstReadingSql(alias: string): string {
  return `(${alias}.created_by <> 'dreamer' AND (${alias}.created_by = 'reader'
    OR ${entryKindSql(alias)} IN (${FIRST_LOOK_KINDS.map((k) => `'${k}'`).join(", ")})))`;
}

/**
 * SQL: the region whose work read the source the first-reading entry `alias` names was written of, from the store's
 * links alone: the entry was first put in its source's memory (its earliest residence link) by the write
 * of the region that had just opened that memory, so it is the region of the latest `opened` link into that memory
 * made no later than that residence. Merges repoint both links and keep their times, so this stays right where two
 * sources' memories (each with its own first reading) were merged into one, and where regions were merged; a region
 * deleted is in the store no more: NULL, as its own `learned in` would say. Ordered by the links' times, not
 * their rowids, which are not always in the order written.
 */
function readInSql(alias: string): string {
  return `(SELECT read_in.id FROM memories read_in WHERE read_in.id = (SELECT op.from_id FROM links home
      JOIN links op ON op.to_id = home.from_id AND op.kind = '${OPENED}' AND op.created_at <= home.created_at
      WHERE home.id = (SELECT first_in.id FROM links first_in WHERE first_in.to_id = ${alias}.id
        AND first_in.residence = 1 ORDER BY first_in.created_at, first_in.rowid LIMIT 1)
      ORDER BY op.created_at DESC, op.rowid DESC LIMIT 1))`;
}

/** SQL: the region the entry `alias` names is of, else NULL (one the dreamer wrote): the one it was learned in, or,
 * for an entry of a first reading (learned in none), the region whose work read its source
 * (`readInSql`); so it is dated and placed as when it was learned in that region. */
export function ownRegionSql(alias: string): string {
  return `COALESCE((SELECT learned.to_id FROM links learned WHERE learned.from_id = ${alias}.id
      AND learned.kind = '${LEARNED_IN}' AND learned.forgetting IS NULL LIMIT 1),
    CASE WHEN ${firstReadingSql(alias)} THEN ${readInSql(alias)} END)`;
}

/** SQL: the entries the learning of the regions `regions` (an SQL list: `(?1)`, bound once, or `(?, ?)`, whose
 * values are bound twice over, once for each part) wrote, as rows `(id, region)`: those learned in each, and the
 * first-reading entries of the sources each opened whose reading was its (`readInSql`: these are learned
 * in no region, and a source opened again holds earlier regions' first readings, which are not its). */
export function regionWroteSql(regions: string): string {
  return `SELECT li.from_id AS id, li.to_id AS region FROM links li
      WHERE li.kind = '${LEARNED_IN}' AND li.from_is = 'entry' AND li.forgetting IS NULL AND li.to_id IN ${regions}
    UNION
    SELECT held.to_id, op.from_id FROM links op
      JOIN links held ON held.from_id = op.to_id AND held.residence = 1 AND held.to_is = 'entry'
      JOIN entries fr ON fr.id = held.to_id
      WHERE op.kind = '${OPENED}' AND op.from_id IN ${regions} AND ${firstReadingSql("fr")}
        AND ${readInSql("fr")} = op.from_id`;
}

/** SQL: 0 for an entry of a source's first reading, 1 for any other. */
function firstRankSql(alias: string): string {
  return `CASE WHEN ${alias}.created_by = 'reader' OR ${entryKindSql(alias)} IN (${FIRST_LOOK_KINDS.map((k) => `'${k}'`).join(", ")}) THEN 0 ELSE 1 END`;
}

function notWrittenSql(entry: string): string {
  return `NOT EXISTS (SELECT 1 FROM links leaf_wf WHERE leaf_wf.from_id = ${entry} AND leaf_wf.kind = '${WRITTEN_FROM}'
    AND leaf_wf.forgetting IS NULL)`;
}

// (the recursive step goes by the link's own index, `INDEXED BY`, so it is bounded by the chain: nested under a read
// that starts from `links`, SQLite otherwise builds an automatic index over every `written from` link each time a chain
// is followed, a read of the whole table each time. The same
// rows either way; `INDEXED BY` fails the statement rather than read the whole table.)
function writtenDownSql(entry: string): string {
  return `WITH RECURSIVE written_down(id) AS (
      SELECT ${entry}
      UNION
      SELECT wf.to_id FROM written_down JOIN links wf INDEXED BY idx_links_from
        ON wf.from_id = written_down.id AND wf.kind = '${WRITTEN_FROM}' AND +wf.forgetting IS NULL)`;
}

/**
 * SQL: 1 where an entry joining a memory is one of the entries the memory began with, else 0, for an experience's
 * memory (any other: 0; a source's first look is said by whoever writes it). `memory` and `entry`: SQL for the two
 * ids; `inRecent`: SQL for whether the memory was still in sight as recent when the entry was learned. An original:
 * written while the memory was in sight as recent, or an entry of the memory's own region; an entry the dreamer wrote,
 * where every entry it was written from is an original there or of that region.
 */
export function originalSql(memory: string, entry: string, inRecent: string): string {
  return `(SELECT CASE
      WHEN own.experience = 0 THEN 0
      WHEN ${inRecent} THEN 1
      WHEN ${ownRegionSql("entry")} IS own.id THEN 1
      WHEN EXISTS (${writtenDownSql(entry)}
          SELECT 1 FROM written_down o JOIN entries ol ON ol.id = o.id
          WHERE ${notWrittenSql("o.id")}
            AND ${ownRegionSql("ol")} IS NOT own.id
            AND NOT EXISTS (SELECT 1 FROM links om
              WHERE om.residence = 1 AND om.from_id = own.id AND om.to_id = o.id AND om.original = 1)) THEN 0
      ELSE 1 END
    FROM memories own JOIN entries entry ON entry.id = ${entry}
    WHERE own.id = ${memory})`;
}

/** SQL: the region the entry `alias` names was learned in (`ownRegionSql`). */
export function lineRegionSql(alias: string): string {
  return ownRegionSql(alias);
}

/** SQL: the order the store wrote the entry `alias` names. */
export function lineOrderSql(alias: string): string {
  return `${alias}.rowid`;
}

/** SQL: whether the entry `alias` names is of a source's first reading: 1, else 0. */
export function lineFirstLookSql(alias: string): string {
  return `(${firstRankSql(alias)} = 0)`;
}

/** SQL: when the region the entry `alias` names was learned in began, else when the entry was learned. */
export function lineRegionTimeSql(alias: string): string {
  return `COALESCE((SELECT learned_region.started_at
      FROM memories learned_region WHERE learned_region.id = ${lineRegionSql(alias)}), ${alias}.learned_at)`;
}

/** SQL: when the entry `alias` names was learned: a first reading's its own time (when the work read the source), any
 * other its region's start. */
export function lineLearnedSql(alias: string): string {
  return `CASE WHEN ${firstRankSql(alias)} = 0 THEN ${alias}.learned_at ELSE ${lineRegionTimeSql(alias)} END`;
}

/** SQL (an ORDER BY list over the residence link `alias`): a memory's entries in the order they were learned; within
 * one region a first reading before the rest, then the order the store wrote them. */
export function memoryLinesOrderSql(alias: string): string {
  const of = (expr: string) => `(SELECT ${expr} FROM entries ordered WHERE ordered.id = ${alias}.to_id)`;
  return [of(lineRegionTimeSql("ordered")), of(firstRankSql("ordered")), of("ordered.rowid"), `${alias}.rowid`].join(
    ", ",
  );
}

// -- what an entry came from ------------------------------------------------------------------------------------------

/** On a memory whose summary is to be made again, in place of what it was made from (`memories.summary_from`). */
export const SUMMARY_OWED = "changed since";

/** The attribute an entry resting on general knowledge carries (no memory holds general knowledge to cite). */
export const GENERAL = "general_knowledge";

/** Whether the store no longer holds the memory as itself: deleted (or merged into one since deleted), merged into
 * another (the one that stands for it now, through every merge since), or as it was (null; also a memory the store
 * never held). One row of `gone` says. */
export function goneFromStore(db: Store, memory: string): "deleted" | { mergedInto: string } | null {
  const row = db.query<{ now: string | null }, [string]>("SELECT now FROM gone WHERE id = ?").get(memory);
  return row === null ? null : row.now === null ? "deleted" : { mergedInto: row.now };
}

/** The memory the store keeps a source in, by the name it is kept under: its own, or the one that was merged into
 * since. Null: none. */
export function memoryOfSource(db: Store, metAs: string): string | null {
  const row = db
    .query<{ id: string | null }, [string, string]>(
      `SELECT
         COALESCE(
           (SELECT id FROM memories WHERE met_as = ? ORDER BY created_at, rowid LIMIT 1),
           (SELECT now FROM gone WHERE met_as = ? ORDER BY rowid DESC LIMIT 1)
         ) AS id`,
    )
    .get(metAs, metAs);
  return row?.id ?? null;
}
