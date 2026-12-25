/**
 * The store: one SQLite file (`schema.sql`: memories, entries and links, with the machinery beside them).
 * Only what opening a store and working in it needs: open to read, open to write, the version, one transaction. The
 * readers and writers of each step are in that step's own folder (`curator/reads.ts`, `learning/write-plan.ts`,
 * `dreamer/changes/`).
 *
 * Through `bun:sqlite`, synchronous: a read is a call, and `db.query(text)` keeps the twenty statements used last
 * prepared (Bun's `Database.MAX_QUERY_CACHE_SIZE`), not every one: one used again past those is prepared again (a
 * dreamer's look uses many more, and raising the number makes no difference to its time).
 */

import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { remakeChangeTriggers } from "./steps.ts";

/** The store's version (`PRAGMA user_version`), as `schema.sql` sets it. No other is read. */
export const STORE_VERSION = 40;

/** A store opened: the connection. */
export type Store = Database;

/**
 * How long a connection that may write waits for another program's lock, in milliseconds. The store is in
 * rollback-journal mode, where a commit needs every reader's lock gone: with no wait, a reader of the live file holding
 * its lock at that instant (a `sqlite3` shell polling it) fails a record's commit with "database is locked".
 */
const BUSY_WAIT_MS = 5000;

/** The file holds a store of another version, or none. */
class OtherVersionError extends Error {}

/** The store's version, 0 for a file with none. */
const versionOf = (db: Database): number =>
  db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version ?? 0;

const hasTables = (db: Database): boolean =>
  (db.query<{ n: number }, []>("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get()?.n ?? 0) > 0;

/** Refuse a store of another version, in one sentence, before any table is read; the connection closed. */
function checked(db: Database, path: string): Database {
  const version = versionOf(db);
  if (version !== STORE_VERSION) {
    db.close();
    throw new OtherVersionError(
      `${path} holds a memory store of version ${version}, not ${STORE_VERSION}: a store of another version is ` +
        "not read; make a new one",
    );
  }
  return db;
}

/**
 * A store opened to read: nothing written, ever (a reader opens a live run's store, and a write from it could lock out
 * the run's), for a kept run's store or a copy of one.
 */
export function openToRead(path: string): Store {
  return checked(new Database(path, { readonly: true }), path);
}

/**
 * A store opened to read on another thread of the run's own process, beside its writing connection (the
 * areas' thread, `dreamer/area-worker.ts`): nothing is written on it, but it is not opened read-only. A connection
 * opened read-only that holds a read in the same process as a writing connection makes the writer's next
 * `BEGIN IMMEDIATE` fail at once with "disk I/O error" (on the same thread too), where
 * a connection opened to write makes it wait its turn as any other reader does. A reader in another process (the
 * console's) is not affected.
 */
export function openToReadBeside(path: string): Store {
  const db = new Database(path, { readwrite: true, create: false });
  // (before anything is read: learning may be writing at that moment, and is waited for)
  db.run(`PRAGMA busy_timeout = ${BUSY_WAIT_MS}`);
  return checked(db, path);
}

/**
 * A store opened to write, foreign keys on. A file with no tables is made a store (`schema.sql`); any other must be of
 * this version. On an existing store the schema is then run again, which makes only
 * its views afresh, and its change triggers are made again (`steps.ts`).
 */
export function openToWrite(path: string): Store {
  const db = new Database(path, { create: true });
  db.run("PRAGMA foreign_keys = ON");
  db.run(`PRAGMA busy_timeout = ${BUSY_WAIT_MS}`);
  const schema = readFileSync(new URL("schema.sql", import.meta.url), "utf8");
  if (!hasTables(db)) {
    db.run(schema);
  } else {
    checked(db, path);
    // (the schema again, which makes nothing a store of this version has and makes its views afresh, as the file
    // has them now)
    db.run(schema);
  }
  // (the store's history for the console's graph: each table's change triggers made from its columns as they are now)
  remakeChangeTriggers(db);
  return db;
}

/** Where a run's store is. */
export const storeIn = (run: string): string => join(run, "memory", "store.sqlite");

/** A run's store, opened to write; made where it is not there yet. */
export function openStore(run: string): Store {
  mkdirSync(join(run, "memory"), { recursive: true });
  return openToWrite(storeIn(run));
}

/** The number of the last region a store holds (none: 0). */
export const lastRegionIn = (db: Store): number =>
  db.query<{ last: number | null }, []>("SELECT MAX(region_number) AS last FROM memories").get()?.last ?? 0;

/**
 * The number of the next region of a store: the store holds one sequence of experiences across runs and chats, so a
 * run on a store already holding work numbers its regions on from the last. No store yet, or no region in
 * it: 1.
 */
export function nextRegionIn(path: string): number {
  if (!existsSync(path)) {
    return 1;
  }
  const db = openToRead(path);
  try {
    return lastRegionIn(db) + 1;
  } finally {
    db.close();
  }
}

/**
 * `fn` in one transaction: committed when it returns, rolled back when it throws. Synchronous, so nothing else on the
 * connection (the thinker's side reads the store on it at any moment) runs between its first write and its commit, and
 * it cannot wait on other work: a model call made inside it would let a view drawn meanwhile read writes not yet
 * committed. The write lock is taken at
 * the start (`IMMEDIATE`): the one writer means to write.
 */
export function transaction<T>(db: Store, fn: () => T): T {
  db.run("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.run("COMMIT");
    return out;
  } catch (error) {
    db.run("ROLLBACK");
    throw error;
  }
}

/**
 * Where the store stands as this connection reads it, for keeping what was read from it only while it
 * stands so: SQLite's `data_version`, which changes with every commit by another connection, and `total_changes()`,
 * which counts every change by this one, committed or not. Null inside a transaction, where nothing read may be kept: a
 * rollback leaves the count moved and the rows as they were.
 */
export function standing(db: Store): string | null {
  if (db.inTransaction) {
    return null;
  }
  const now = db
    .query<{ data: number; changes: number }, []>(
      "SELECT data_version AS data, total_changes() AS changes FROM pragma_data_version()",
    )
    .get();
  return `${now?.data}:${now?.changes}`;
}

/**
 * `fn` in a transaction always rolled back: what it writes is there only for what it reads after (a
 * record's write made to read what its summaries will be sent). Synchronous, for the same reason as `transaction`:
 * nothing else on the connection sees what it wrote.
 */
export function rolledBack<T>(db: Store, fn: () => T): T {
  db.run("BEGIN IMMEDIATE");
  try {
    return fn();
  } finally {
    db.run("ROLLBACK");
  }
}
