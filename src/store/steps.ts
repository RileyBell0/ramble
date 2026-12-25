/**
 * The store's own history, for seeing only: `changes` holds the old values of what an update moved, or a deleted row
 * whole, written by triggers made here from each table's columns as they are when the store is opened to write. A
 * step's row (`steps`, `beginStep`) is written where its work begins: a region's learning (`learning/write-plan.ts`),
 * and each landing of the dreamer's (`dreamer/pending.ts`). No model is shown either, and nothing undoes anything by
 * them. The harness reads one thing of them: whether the dreamer has landed since (`dreamerLandings`).
 */

import type { Database } from "bun:sqlite";

/** The tables no change is logged for: the log itself, the steps, and `events` (only ever added to; it is the why). */
const NOT_LOGGED: ReadonlySet<string> = new Set(["steps", "changes", "events"]);

/** The prefix of every trigger made here, so they are found and made again by name alone. */
const LOGGED_PREFIX = "logged_";

/** An identifier quoted for SQL. */
const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`;

/**
 * SQL: one old or new value as JSON: a real to 17 digits (SQLite's own JSON keeps 15, which loses a time's last digits), a blob (a vector) as its length in bytes, anything else as it is.
 */
const valueSql = (ref: string): string =>
  `CASE typeof(${ref}) WHEN 'real' THEN json(printf('%!.17g', ${ref})) WHEN 'blob' THEN length(${ref}) ELSE ${ref} END`;

/** SQL: a JSON object of `columns` of the row `row` (old or new) names, each as `valueSql` gives it. */
const objectSql = (row: string, columns: readonly string[]): string =>
  `json_object(${columns.map((c) => `'${c}', ${valueSql(`${row}.${quoted(c)}`)}`).join(", ")})`;

/** The tables a step's marks name: each one's highest rowid as the step began. */
export const STEP_TABLES = [
  "memories",
  "entries",
  "links",
  "sniffs",
  "smells",
  "mentions",
  "shown",
  "events",
  "flags",
  "embeddings",
  "readings",
  "gone",
];

/** SQL: each of `STEP_TABLES`' highest rowid now, as a JSON array in that order. */
const MARKS_SQL = `json_array(${STEP_TABLES.map((table) => `coalesce((SELECT max(rowid) FROM ${table}), 0)`).join(", ")})`;

/**
 * A step begun: its row, with the tables' marks as it begins, before anything of its work is written. `kind`: what does
 * the work ("region", a region's learning; "dreamer", a landing of a look's), `who` the look's id, `region` the region
 * learned (null for the dreamer's).
 */
export function beginStep(
  db: Database,
  o: Readonly<{ kind: "region" | "dreamer"; who: string; region: string | null; runId: string; at: number }>,
): void {
  db.query(`INSERT INTO steps (kind, who, region, run_id, at, marks) VALUES (?, ?, ?, ?, ?, ${MARKS_SQL})`).run(
    o.kind,
    o.who,
    o.region,
    o.runId,
    o.at,
  );
}

/** How many times the dreamer has written to the store. */
export const dreamerLandings = (db: Database): number =>
  db.query<{ n: number }, []>("SELECT count(*) AS n FROM steps WHERE kind = 'dreamer'").get()?.n ?? 0;

/** SQL: the newest step's id (one lookup), or null before any. */
const NEWEST_STEP = "(SELECT max(id) FROM steps)";

/** Where a change to a row of `table` is logged: the table's name and the row's rowid, as SQL over the row `row`. */
const loggedAs = (table: string, row: "old" | "new"): { tbl: string; rid: string } => ({
  tbl: `'${table}'`,
  rid: `${row}.rowid`,
});

/** The CREATE statements of a table's two triggers: an update's moved columns' old values, a delete's row whole. */
function changeTriggersFor(table: string, columns: readonly string[]): string[] {
  const moved = (c: string) => `old.${quoted(c)} IS NOT new.${quoted(c)}`;
  // the columns that did not move are taken out of the whole object (a path to a key not there is no change)
  const unmoved = columns.map((c) => `CASE WHEN ${moved(c)} THEN '$.__moved' ELSE '$.${c}' END`).join(", ");
  const updated = loggedAs(table, "new");
  const deleted = loggedAs(table, "old");
  return [
    `CREATE TRIGGER ${quoted(`${LOGGED_PREFIX}${table}_update`)} AFTER UPDATE ON ${quoted(table)}
WHEN ${columns.map(moved).join(" OR ")}
BEGIN
    INSERT INTO changes (step, tbl, rid, op, was) VALUES (${NEWEST_STEP}, ${updated.tbl}, ${updated.rid}, 'update',
        json_remove(${objectSql("old", columns)}, ${unmoved}));
END`,
    `CREATE TRIGGER ${quoted(`${LOGGED_PREFIX}${table}_delete`)} AFTER DELETE ON ${quoted(table)}
BEGIN
    INSERT INTO changes (step, tbl, rid, op, was) VALUES (${NEWEST_STEP}, ${deleted.tbl}, ${deleted.rid}, 'delete',
        ${objectSql("old", columns)});
END`,
  ];
}

/**
 * Every table's change triggers made again from its columns as they are now (`pragma table_info`), in one transaction:
 * the old ones dropped by name first. Run where a store is opened to write, so a column a later version adds is logged
 * with no one remembering.
 */
export function remakeChangeTriggers(db: Database): void {
  const old = db
    .query<{ name: string }, [number, string]>(
      "SELECT name FROM sqlite_master WHERE type = 'trigger' AND substr(name, 1, ?) = ?",
    )
    .all(LOGGED_PREFIX.length, LOGGED_PREFIX);
  // (`table_list` tells an ordinary table from a full-text one and its shadow tables)
  const tables = db
    .query<{ name: string }, []>(
      "SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name",
    )
    .all()
    .map((one) => one.name)
    .filter((name) => !NOT_LOGGED.has(name));
  const made = tables.flatMap((table) =>
    changeTriggersFor(
      table,
      db
        .query<{ name: string }, [string]>("SELECT name FROM pragma_table_info(?)")
        .all(table)
        .map((one) => one.name),
    ),
  );
  db.transaction(() => {
    for (const { name } of old) {
      db.run(`DROP TRIGGER IF EXISTS ${quoted(name)}`);
    }
    for (const create of made) {
      db.run(create);
    }
  })();
}
