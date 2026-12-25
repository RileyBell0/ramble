/**
 * The curator's reads of the store, read-only, synchronous through `bun:sqlite`. The walks need one thing of it: the
 * links at a thing, each with what is at its other end. Every kind of link is read the same way; which kinds a walk may
 * follow is each link's own word (`walkable`), and only links in force are read. A lookup is made once a curation:
 * walks that cross the same link share it.
 *
 * A grouping (a memory that is not visible) is read as any other end of a link, and said to be one (`grouping`): what
 * a walk does on reaching one is the walk's own rule.
 */

import type { SQLQueryBindings } from "bun:sqlite";
import { dreamerHeldSql, forgottenSql, inMemorySql, lineRegionSql, memoryLinesOrderSql } from "../store/rules.ts";
import type { Store } from "../store/store.ts";

/** Link's kinds whose two sides always come together, never left to chance. */
export const CHANGE_KINDS: readonly string[] = ["changed_by", "differs", "exception_to"];

/** How far a recall's region looks for the one beside it with something at its gist. */
const RECALL_WALK = 32;

/** SQLite's bound values a statement: ids are read in chunks of this many. */
const CHUNK = 500;

const marks = (n: number): string => Array.from({ length: n }, () => "?").join(", ");

/** Rows of one statement. */
export function rows<T>(db: Store, sql: string, ...params: SQLQueryBindings[]): T[] {
  return db.query(sql).all(...params) as T[]; // cast: the rows as the caller's statement selects them
}

/** Rows of one statement asked of ids in chunks (each chunk's ids bound first, then `after`), the chunks' rows one
 * after another. */
export function rowsIn<T>(
  db: Store,
  ids: Iterable<string>,
  sql: (marks: string) => string,
  ...after: SQLQueryBindings[]
): T[] {
  const all = [...new Set(ids)];
  const out: T[] = [];
  for (let at = 0; at < all.length; at += CHUNK) {
    const chunk = all.slice(at, at + CHUNK);
    out.push(...rows<T>(db, sql(marks(chunk.length)), ...chunk, ...after));
  }
  return out;
}

/** A vector as the store keeps it: `dim` little-endian float32s; null for a blob of any other size. */
export function decode(blob: Uint8Array, dim: number): Float32Array | null {
  return blob.length === dim * 4 ? new Float32Array(blob.slice().buffer) : null;
}

/** An entry in a memory, or a memory holding an entry. */
type Held = Readonly<{ id: string }>;

/** A link at a thing, seen from it: its kind, what is at the other end, and which way it runs from here ("": no
 * direction). */
export type LinkAt = Readonly<{
  link: string;
  kind: string;
  other: Readonly<{ is: "entry" | "memory"; id: string }>;
  points: "out" | "in" | "";
  /** the other end is a grouping: a memory that is not visible */
  grouping: boolean;
}>;

/** When a thing was written, and the region it is of or was learned in (null: none). */
type Fact = Readonly<{ id: string; region: string | null; at: number }>;

/** The region just before or after a region's memory with something at its gist, within `RECALL_WALK` regions, one of
 * `hidden` passed over as nothing (a recall's neighbours). */
export function regionNeighbours(
  db: Store,
  memory: string,
  hidden: ReadonlySet<string>,
): { before: string | null; after: string | null } {
  const [place] = rows<{ number: number }>(
    db,
    "SELECT region_number AS number FROM memories WHERE id = ? AND experience = 1",
    memory,
  );
  if (place === undefined) {
    return { before: null, after: null };
  }
  const side = (which: "before" | "after"): string | null => {
    const near = rows<{ id: string; gist: string }>(
      db,
      `SELECT id, summary_gist AS gist FROM memories WHERE region_number ${which === "before" ? "<" : ">"} ?
        ORDER BY region_number ${which === "before" ? "DESC" : "ASC"} LIMIT ?`,
      place.number,
      RECALL_WALK,
    );
    return near.find((one) => one.gist.trim() !== "" && !hidden.has(one.id))?.id ?? null;
  };
  return { before: side("before"), after: side("after") };
}

/** The store's readers for one curation. */
export class Reads {
  private readonly memo = new Map<string, unknown>();
  private readonly kindCounts = new Map<string, Map<string, number>>();

  constructor(
    readonly db: Store,
    private readonly o: Readonly<{
      /** an entry forgotten in a memory and not yet lost (`dreamerHeldSql`) reached there as any other (the dreamer's
       * area; every other view skips it) */
      seesForgotten?: boolean;
    }> = {},
  ) {}

  /** One lookup, made once a curation under its reader. */
  private look<T>(reader: string, id: string, query: () => T[]): T[] {
    const key = `${reader}\u0000${id}`;
    const had = this.memo.get(key);
    if (had !== undefined) {
      return had as T[]; // cast: the memo holds only what this reader read
    }
    const got = query();
    this.memo.set(key, got);
    return got;
  }

  /** SQL: the link `alias` is in force for this reader: active, or (a reader that sees them) forgotten. */
  private inForce(alias: string): string {
    return this.o.seesForgotten === true ? dreamerHeldSql(alias) : `${alias}.forgetting IS NULL`;
  }

  /** Where an entry or a memory was written in the store's order (its rowid; none: the largest number). */
  writtenOf(key: string): number {
    const space = key.indexOf(" ");
    const [grain, id] = [key.slice(0, space), key.slice(space + 1)];
    return (
      this.look("written", key, () =>
        rows<{ written: number }>(
          this.db,
          `SELECT rowid AS written FROM ${grain === "line" ? "entries" : "memories"} WHERE id = ?`,
          id,
        ),
      )[0]?.written ?? Number.MAX_SAFE_INTEGER
    );
  }

  // -- the links at a thing -------------------------------------------------------------------------------------------

  /** Every link a walk may follow at an entry or a memory, in the order written, each seen from it. */
  linksAt(id: string): LinkAt[] {
    return this.look("links at", id, () =>
      rows<{
        link: string;
        kind: string;
        directed: number;
        out: number;
        is: "entry" | "memory";
        id: string;
        grouping: number;
      }>(
        this.db,
        `SELECT k.link, k.kind, k.directed, k.out, k.other_is AS "is", k.other_id AS id,
            COALESCE((SELECT far.visible = 0 FROM memories far WHERE k.other_is = 'memory' AND far.id = k.other_id), 0) AS grouping
          FROM (
            SELECT rowid, id AS link, kind, directed, walkable, forgetting, 1 AS out, to_is AS other_is, to_id AS other_id
              FROM links WHERE from_id = ?1
            UNION ALL
            SELECT rowid, id, kind, directed, walkable, forgetting, 0, from_is, from_id FROM links WHERE to_id = ?1
          ) k
          WHERE k.walkable = 1 AND ${this.inForce("k")} ORDER BY k.rowid`,
        id,
      ).map((row) => ({
        link: row.link,
        kind: row.kind,
        other: { is: row.is, id: row.id },
        points: row.directed === 0 ? "" : row.out === 1 ? "out" : "in",
        grouping: row.grouping === 1,
      })),
    );
  }

  /** How many links of one kind a walk may follow at a thing: how busy that kind is there. */
  kindCount(id: string, kind: string): number {
    let counts = this.kindCounts.get(id);
    if (counts === undefined) {
      counts = new Map();
      for (const one of this.linksAt(id)) {
        counts.set(one.kind, (counts.get(one.kind) ?? 0) + 1);
      }
      this.kindCounts.set(id, counts);
    }
    return counts.get(kind) ?? 0;
  }

  // -- residence ------------------------------------------------------------------------------------------------------

  /** A memory's entries, in the order they were learned (forgotten there or not). */
  linesOf(memory: string): Held[] {
    return this.look("lines", memory, () =>
      rows<Held>(
        this.db,
        `SELECT ml.to_id AS id FROM links ml
          WHERE ml.from_id = ? AND ml.residence = 1 AND ${inMemorySql("ml")} ORDER BY ${memoryLinesOrderSql("ml")}`,
        memory,
      ),
    );
  }

  /** An entry to the memories it resides in (not forgotten there; a grouping is not one), in the order it joined. */
  holdersOf(line: string): Held[] {
    return this.look("holders", line, () =>
      rows<Held>(
        this.db,
        `SELECT ml.from_id AS id FROM links ml
          JOIN memories held_in ON held_in.id = ml.from_id AND held_in.visible = 1
          WHERE ml.to_id = ? AND ml.residence = 1 AND ${this.inForce("ml")} ORDER BY ml.rowid`,
        line,
      ),
    );
  }

  /** Whether the store holds a memory of this id that a view may show. */
  visible(memory: string): boolean {
    return (
      this.look("visible", memory, () =>
        rows<{ visible: number }>(this.db, "SELECT visible FROM memories WHERE id = ?", memory),
      )[0]?.visible === 1
    );
  }

  // -- facts ----------------------------------------------------------------------------------------------------------

  /** Each entry's region (as every reader dates one) and when that region was learned (else when the entry was). */
  lineFacts(ids: readonly string[]): Map<string, Fact> {
    const region = lineRegionSql("l");
    const found = rowsIn<{ id: string; region: string | null; own: number; region_at: number | null }>(
      this.db,
      [...ids].toSorted(),
      (m) => `SELECT l.id, ${region} AS region, l.learned_at AS own, e.created_at AS region_at
        FROM entries l LEFT JOIN memories e ON e.id = ${region} WHERE l.id IN (${m})`,
    );
    return new Map(found.map((row) => [row.id, { id: row.id, region: row.region, at: row.region_at ?? row.own }]));
  }

  /** Each memory: the region it is of, itself, where it is one's; and when it was made. */
  memoryFacts(ids: readonly string[]): Map<string, Fact> {
    const found = rowsIn<{ id: string; is_region: number; created_at: number }>(
      this.db,
      [...ids].toSorted(),
      (m) => `SELECT id, experience AS is_region, created_at FROM memories WHERE id IN (${m})`,
    );
    return new Map(
      found.map((row) => [row.id, { id: row.id, region: row.is_region === 1 ? row.id : null, at: row.created_at }]),
    );
  }
}

/** The region each entry was learned in (null: none, as of one the dreamer wrote). */
export function lineRegions(db: Store, ids: Iterable<string>): Map<string, string | null> {
  return new Map(
    rowsIn<{ id: string; region: string | null }>(
      db,
      ids,
      (m) => `SELECT l.id, ${lineRegionSql("l")} AS region FROM entries l WHERE l.id IN (${m})`,
    ).map((row) => [row.id, row.region]),
  );
}

/** The entries forgotten in each memory, by memory. */
export function forgottenIn(db: Store, memories: readonly string[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const row of rowsIn<{ entry: string; memory: string }>(
    db,
    memories,
    (m) => `SELECT tl.to_id AS entry, tl.from_id AS memory FROM links tl
      WHERE tl.from_id IN (${m}) AND tl.residence = 1 AND ${forgottenSql("tl")}`,
  )) {
    out.set(row.memory, (out.get(row.memory) ?? new Set<string>()).add(row.entry));
  }
  return out;
}
