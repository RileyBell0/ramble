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
import { dreamerHeldSql, lineRegionSql, memoryLinesOrderSql } from "../store/rules.ts";
import type { Store } from "../store/store.ts";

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

/** `rowsIn`, each row handed to `each` as it is read and not kept: for rows too big to hold all at once. */
export function eachRowIn<T>(
  db: Store,
  ids: Iterable<string>,
  sql: (marks: string) => string,
  each: (row: T) => void,
  ...after: SQLQueryBindings[]
): void {
  const all = [...new Set(ids)];
  for (let at = 0; at < all.length; at += CHUNK) {
    const chunk = all.slice(at, at + CHUNK);
    for (const row of db.query(sql(marks(chunk.length))).iterate(...chunk, ...after)) {
      each(row as T); // cast: the row as the caller's statement selects it
    }
  }
}

/** A vector as the store keeps it: `dim` little-endian float32s; null for a blob of any other size. */
export function decode(blob: Uint8Array, dim: number): Float32Array | null {
  return blob.length === dim * 4 ? new Float32Array(blob.slice().buffer) : null;
}

/** An entry in a memory, or a memory holding an entry. */
type Held = Readonly<{ id: string }>;

/** A memory or an entry, by its id in the store. */
export type Thing = Readonly<{ is: "entry" | "memory"; id: string }>;

/** A link at a thing, seen from it: its kind, what is at the other end, and which way it runs from here ("": no
 * direction). */
export type LinkAt = Readonly<{
  link: string;
  kind: string;
  other: Thing;
  points: "out" | "in" | "";
  /** the other end is a grouping: a memory that is not visible */
  grouping: boolean;
}>;

/** The store's readers for one curation. */
export class Reads {
  private readonly memo = new Map<string, unknown>();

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

  // -- residence ------------------------------------------------------------------------------------------------------

  /** A memory's entries, in the order they were learned (forgotten there or not). */
  linesOf(memory: string): Held[] {
    return this.look("lines", memory, () =>
      rows<Held>(
        this.db,
        `SELECT ml.to_id AS id FROM links ml
          WHERE ml.from_id = ? AND ml.residence = 1 AND ${this.inForce("ml")} ORDER BY ${memoryLinesOrderSql("ml")}`,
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
