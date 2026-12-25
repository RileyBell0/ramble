/**
 * A chat's memory, for looking at: as it is now, or as it stood at any time before. The store itself is never opened,
 * since the run writes it: what is opened is a copy, made again when the store has changed.
 */

import { Database } from "bun:sqlite";
import { constants, copyFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EMBED_MODEL } from "../../src/driver/embed.ts";
import type { Entry, TieEnd } from "../../src/shared/context/types.ts";
import { readMemory } from "../../src/store/read-memory.ts";
import { STEP_TABLES } from "../../src/store/steps.ts";
import { STORE_VERSION, type Store, storeIn } from "../../src/store/store.ts";
import { Refused, type Runs } from "./runs.ts";
import type { Details, End, EntryShown, GraphLink, History, MemoryRow, MemoryShown, Step } from "./types.ts";

export function createMemories(runs: Runs) {
  const cache = join(tmpdir(), `console-${process.pid}`);
  process.on("exit", () => rmSync(cache, { recursive: true, force: true }));
  type Copy = { path: string; db: Store; of: string; past: Map<number, Store> };
  const copies = new Map<string, Copy>();

  const stampOf = (store: string): string =>
    [store, `${store}-journal`]
      .map((file) => statSync(file, { throwIfNoEntry: false }))
      .map((stat) => `${stat?.size}.${stat?.mtimeMs}`)
      .join("-");

  const letGo = (id: string): void => {
    const copy = copies.get(id);
    for (const db of copy === undefined ? [] : [copy.db, ...copy.past.values()]) {
      db.close();
    }
    copies.delete(id);
    rmSync(join(cache, id), { recursive: true, force: true });
  };

  /** the newest copy of a chat's store */
  function copyOf(id: string): Copy {
    const store = storeIn(runs.folderOf(id));
    if (!existsSync(store)) {
      throw new Refused("it has no memory yet");
    }
    for (let tries = 0; tries < 20; tries += 1) {
      const of = stampOf(store);
      const had = copies.get(id);
      if (had?.of === of) {
        return had;
      }
      letGo(id);
      const path = join(cache, id, "store.sqlite");
      mkdirSync(join(cache, id), { recursive: true });
      // (with its journal, where it was being written: what was half done is undone as the copy is opened)
      for (const end of ["", "-journal"]) {
        if (existsSync(store + end)) {
          copyFileSync(store + end, path + end, constants.COPYFILE_FICLONE);
        }
      }
      // (written to while it was copied: the two files may not belong together)
      if (stampOf(store) !== of) {
        Bun.sleepSync(25);
        continue;
      }
      const db = opened(path);
      const copy = { path, db, of, past: new Map() };
      copies.set(id, copy);
      return copy;
    }
    throw new Refused("the memory is being written too fast to copy: try again");
  }

  /** each time the store was written to, in order, and when. (The store's own time for a region's is when the thinker
   * finished the region; when it was learned and written is in the log.) */
  function stepsOf(id: string): Step[] {
    const written = runs.written(id);
    let last = 0;
    return copyOf(id)
      .db.query<Step & { memory: string | null }, []>(
        `SELECT s.id, s.kind, s.at, s.region AS memory, m.region_number AS region
         FROM steps s LEFT JOIN memories m ON m.id = s.region ORDER BY s.id`,
      )
      .all()
      .map(({ memory, at, ...step }) => {
        // (each a moment after the one before, so that every one of them can be looked at)
        last = Math.max(written.get(memory ?? "") ?? at, last + 1e-5);
        return { ...step, at: last };
      });
  }

  /** the store as it stood at `at` (null: now) */
  function storeAt(id: string, at: number | null): Store {
    const copy = copyOf(id);
    const first = at === null ? undefined : stepsOf(id).find((one) => one.at > at);
    if (first === undefined) {
      return copy.db;
    }
    let past = copy.past.get(first.id);
    if (past === undefined) {
      const path = `${copy.path}.${first.id}`;
      copyFileSync(copy.path, path, constants.COPYFILE_FICLONE);
      past = opened(path);
      try {
        stepBack(past, first.id);
      } catch (error) {
        past.close();
        throw error;
      }
      copy.past.set(first.id, past);
      const [oldest] = copy.past.keys();
      if (copy.past.size > 6 && oldest !== undefined) {
        copy.past.get(oldest)?.close();
        copy.past.delete(oldest);
        rmSync(`${copy.path}.${oldest}`, { force: true });
      }
    }
    return past;
  }

  return {
    letGo,

    /** something read of the memory as it is now */
    reading: <T>(id: string, read: (db: Store) => T): T => read(copyOf(id).db),

    /** a copy of the memory as it is now, whole, for a new chat to begin from */
    copyTo(id: string, path: string): void {
      const { db } = copyOf(id);
      const other = db
        .query<{ model: string }, [string]>("SELECT DISTINCT model FROM embeddings WHERE model <> ?")
        .get(EMBED_MODEL);
      if (other !== null) {
        throw new Refused(`its memory was embedded with ${other.model}, and a chat embeds with ${EMBED_MODEL}`);
      }
      writeFileSync(path, db.serialize(), { flag: "wx" });
    },

    steps: stepsOf,

    list: (id: string, at: number | null): MemoryRow[] =>
      storeAt(id, at)
        .query<Titled & { entries: number; created: number; visible: number }, []>(
          `SELECT ${TITLED}, m.created_at AS created, m.visible,
             (SELECT count(*) FROM links l WHERE l.from_id = m.id AND l.residence = 1 AND l.forgetting IS NULL) AS entries
           FROM memories m ORDER BY m.created_at DESC`,
        )
        .all()
        .map((row) => ({
          id: row.id,
          title: titleOf(row),
          kind: kindOf(row),
          line: row.summary_line,
          entries: row.entries,
          created: row.created,
          visible: row.visible === 1,
        })),

    /** All the memory has ever held, each thing with the step it came at and the one it went at: the map at any time is
     * what was there by then. A tie whose end moved, as memories were merged, is one tie for each place it stood. */
    history(id: string): History {
      const { db } = copyOf(id);
      const steps = db.query<{ id: number; marks: string }, []>("SELECT id, marks FROM steps ORDER BY id").all();
      const marks = steps.map((one) => JSON.parse(one.marks) as number[]); // cast: each table's highest row, as logged
      const place = new Map(steps.map((one, n) => [one.id, n]));
      /** the step a row was written in: the last begun before it was there */
      const cameIn = (table: number, rid: number): number => {
        let [low, high] = [0, steps.length];
        while (low < high) {
          const middle = (low + high) >> 1;
          if ((marks[middle]?.[table] ?? 0) < rid) {
            low = middle + 1;
          } else {
            high = middle;
          }
        }
        return Math.max(0, low - 1);
      };
      const today = columnsAsToday(db);
      const changes = changesFrom(db, 0).filter((one) => ["memories", "entries", "links"].includes(one.tbl));

      const nodes: History["nodes"] = [];
      const add = (row: Titled & { source: number }, rid: number, went: number | null): void => {
        nodes.push({
          id: row.id,
          is: "memory",
          kind: kindOf(row),
          title: titleOf(row).slice(0, TITLE_CHARS),
          source: row.source === 1,
          came: cameIn(0, rid),
          went,
        });
      };
      for (const { rid, ...row } of db
        .query<Titled & { source: number; rid: number }, []>(
          `SELECT ${TITLED}, m.met_as IS NOT NULL AS source, m.rowid AS rid FROM memories m`,
        )
        .all()) {
        add(row, rid, null);
      }
      const addEntry = (one: string, words: string, rid: number, went: number | null): void => {
        const title = words.slice(0, TITLE_CHARS);
        nodes.push({ id: one, is: "entry", kind: "entry", title, source: false, came: cameIn(1, rid), went });
      };
      for (const { rid, id: one, words } of db
        .query<{ rid: number; id: string; words: string }, []>("SELECT rowid AS rid, id, words FROM entries")
        .all()) {
        addEntry(one, words, rid, null);
      }

      type Tie = GraphLink & { forgotten: boolean; until: number | null };
      const ties = new Map<number, Tie>();
      for (const { rid, ...tie } of db
        .query<GraphLink & { rid: number; forgetting: number | null }, []>(
          `SELECT rowid AS rid, id, from_id AS "from", to_id AS "to", kind, forgetting FROM links`,
        )
        .all()) {
        const { forgetting, ...link } = tie;
        ties.set(rid, { ...link, forgotten: forgetting !== null, until: null });
      }
      const links: History["links"] = [];
      const stood = ({ forgotten, until, ...link }: Tie, came: number): void => {
        if (!forgotten && (until === null || came < until)) {
          links.push({ ...link, came, went: until });
        }
      };
      // (from now back to the beginning: at each change what a tie was after it is known, and what it was before is said)
      for (const { step, tbl, rid, op, was } of changes.toReversed()) {
        const when = place.get(step) ?? 0;
        const row = today(tbl, rid, was);
        if (op === "delete" && tbl === "memories") {
          const { attributes, region_number = null, summary_line = "", met_as = null } = row;
          const gone = { id: String(row.id), attributes: String(attributes), summary_line: String(summary_line) };
          add({ ...gone, region_number: region_number as number | null, source: met_as === null ? 0 : 1 }, rid, when); // cast: the column's own
        } else if (op === "delete" && tbl === "entries") {
          addEntry(String(row.id), String(row.words), rid, when);
        } else if (op === "delete") {
          const { id: one, from_id, to_id, kind, forgetting = null } = row;
          const link = { id: String(one), from: String(from_id), to: String(to_id), kind: String(kind) };
          ties.set(rid, { ...link, forgotten: forgetting !== null, until: when });
        } else if (tbl === "links" && ("from_id" in row || "to_id" in row || "forgetting" in row)) {
          const tie = ties.get(rid);
          if (tie !== undefined) {
            const { from_id = tie.from, to_id = tie.to } = row;
            const forgotten = "forgetting" in row ? row.forgetting !== null : tie.forgotten;
            if (from_id !== tie.from || to_id !== tie.to || forgotten !== tie.forgotten) {
              stood(tie, when);
              ties.set(rid, { ...tie, from: String(from_id), to: String(to_id), forgotten, until: when });
            }
          }
        }
      }
      for (const [rid, tie] of ties) {
        stood(tie, cameIn(2, rid));
      }
      const known = new Set(nodes.map((one) => one.id));
      return { nodes, links: links.filter((one) => known.has(one.from) && known.has(one.to)) };
    },

    memory(id: string, memory: string, at: number | null): MemoryShown {
      const db = storeAt(id, at);
      const found = readMemory(db, memory);
      if (found === null) {
        const now = db.query<{ now: string | null }, [string]>("SELECT now FROM gone WHERE id = ?").get(memory);
        throw new Refused(
          now === null
            ? "the memory was not there at that time"
            : now.now === null
              ? "the dreamer deleted this memory"
              : `the dreamer merged this memory into another: ${now.now}`,
        );
      }
      const { memory: it } = found;
      const entry = (one: Entry): EntryShown => ({
        id: one.databaseId,
        text: one.text,
        attrs: one.attrs,
        learned: one.learnedAt.epochMilliseconds / 1000,
        from: [
          ...one.from.map((end) => endOf(db, end)),
          ...(one.fromGeneralKnowledge ? [{ id: "", title: "general knowledge", memory: null }] : []),
        ],
        ties: tiesOf(db, one.ties),
      });
      const row = db.query<Titled, [string]>(`SELECT ${TITLED} FROM memories m WHERE m.id = ?`).get(memory);
      return {
        id: memory,
        title: row === null ? memory : titleOf(row),
        attrs: it.attrs,
        ...it.summaries,
        ties: tiesOf(db, it.ties),
        firstLook: (it.firstLook?.entries ?? []).map(entry),
        entries: it.entries.map(entry),
        addedLater: it.addedLater.map(entry),
        history: db
          .query<{ at: number; kind: string; actor: string; entry: string | null; note: string }, [string]>(
            `SELECT e.at, e.kind, e.actor, n.words AS entry, e.note FROM events e LEFT JOIN entries n ON n.id = e.entry_id
             WHERE e.memory_id = ?1 OR e.entry_id IN (SELECT to_id FROM links WHERE from_id = ?1 AND residence = 1)
             ORDER BY e.id DESC LIMIT 300`,
          )
          .all(memory)
          .map((one) => ({ ...one, note: JSON.parse(one.note) as Details })), // cast: the store keeps an object
      };
    },
  };
}

export type Memories = ReturnType<typeof createMemories>;

/** A copy opened to be changed: what the run left unfinished is put right in it as it opens. */
function opened(path: string): Store {
  const db = new Database(path);
  const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version;
  if (version !== STORE_VERSION) {
    db.close();
    throw new Refused(`its memory is of version ${version}, and this console reads ${STORE_VERSION}`);
  }
  db.run("PRAGMA journal_mode = DELETE");
  return db;
}

/**
 * A copy put back to how it stood as step `step` began, by the store's own record: every row made since is taken out,
 * and every change since is undone, the newest first. (A deleted vector comes back as its length alone, and nothing here
 * reads one.)
 */
function stepBack(db: Store, step: number): void {
  db.run("PRAGMA foreign_keys = OFF");
  const marks = db.query<{ marks: string }, [number]>("SELECT marks FROM steps WHERE id = ?").get(step);
  const triggers = db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'trigger'").all();
  const looked = new Set(["memories", "entries", "links", "gone", "events"]);
  const today = columnsAsToday(db);
  db.transaction(() => {
    for (const { name } of triggers) {
      db.run(`DROP TRIGGER "${name}"`);
    }
    for (const { tbl, rid, op, was } of changesFrom(db, step).toReversed()) {
      if (!looked.has(tbl)) {
        continue;
      }
      const row = Object.entries(today(tbl, rid, was));
      const columns = row.map(([name]) => `"${name}"`);
      const values = row.map(([, value]) => value);
      if (op === "delete") {
        // (its place may have been given to a newer row since, which is on its way out)
        db.query(
          `INSERT OR REPLACE INTO "${tbl}" (${["rowid", ...columns].join(", ")})
           VALUES (${["rowid", ...columns].map(() => "?").join(", ")})`,
        ).run(rid, ...values);
      } else if (columns.length > 0) {
        db.query(`UPDATE "${tbl}" SET ${columns.map((one) => `${one} = ?`).join(", ")} WHERE rowid = ?`).run(
          ...values,
          rid,
        );
      }
    }
    const highest = JSON.parse(marks?.marks ?? "[]") as number[]; // cast: each table's highest row, as the store logs them
    for (const [n, table] of STEP_TABLES.entries()) {
      if (looked.has(table)) {
        db.query(`DELETE FROM "${table}" WHERE rowid > ?`).run(highest[n] ?? 0);
      }
    }
    db.query("DELETE FROM steps WHERE id >= ?").run(step);
  })();
}

type Row = Record<string, string | number | null>;
type Change = { step: number; tbl: string; rid: number; op: string; was: Row };

/** What each change since a step's beginning moved, oldest first. */
const changesFrom = (db: Store, step: number): Change[] =>
  db
    .query<Omit<Change, "was"> & { was: string }, [number]>(
      "SELECT step, tbl, rid, op, was FROM changes WHERE step >= ? ORDER BY id",
    )
    .all(step)
    .map((one) => ({ ...one, was: JSON.parse(one.was) as Row })); // cast: a row's columns, as the store logs them

/**
 * A row's old values under the columns the store has now. A store may have been written in part under an older form:
 * what that said in other columns is said again here, and what is kept nowhere now is left out.
 */
function columnsAsToday(db: Store): (tbl: string, rid: number, was: Row) => Row {
  const known = new Map<string, Set<string>>();
  const columnsOf = (tbl: string): Set<string> => {
    const had =
      known.get(tbl) ??
      new Set(
        db
          .query<{ name: string }, []>(`PRAGMA table_info("${tbl}")`)
          .all()
          .map((c) => c.name),
      );
    known.set(tbl, had);
    return had;
  };
  const nowOf = new Map(
    db.query<{ id: string; now: string | null }, []>("SELECT id, now FROM gone").values() as [string, string | null][], // cast: the two asked for
  );
  const lastOf = (id: unknown): unknown => {
    let last = id;
    for (let next = nowOf.get(String(last)); next != null; next = nowOf.get(next)) {
      last = next;
    }
    return last;
  };
  // (as they are at the end: a merge moves a tie's end to the memory made, so an old end leads to the one it is now)
  const ends = new Map(
    db
      .query<{ rid: number; from_id: string; to_id: string }, []>("SELECT rowid AS rid, from_id, to_id FROM links")
      .all()
      .map(({ rid, ...end }) => [rid, end]),
  );
  return (tbl, rid, was) => {
    const row: Row = { ...was };
    if (tbl === "links") {
      if ("status" in row && !columnsOf(tbl).has("status")) {
        row.forgetting = row.status === "active" ? null : 0;
      }
      // (a kind of tie may have been turned round since: an end is put back where the thing it led to stands now)
      const now = ends.get(rid);
      if (now !== undefined && now.from_id !== now.to_id) {
        const from = row.from_id !== undefined && lastOf(row.from_id) === now.to_id ? "to_id" : "from_id";
        const to = row.to_id !== undefined && lastOf(row.to_id) === now.from_id ? "from_id" : "to_id";
        const { from_id, to_id, ...rest } = row;
        Object.assign(
          rest,
          from_id === undefined ? {} : { [from]: from_id },
          to_id === undefined ? {} : { [to]: to_id },
        );
        return only(rest, columnsOf(tbl));
      }
    }
    if (tbl === "memories" && row.first_block != null && !columnsOf(tbl).has("first_block")) {
      row.experience = 1;
    }
    return only(row, columnsOf(tbl));
  };
}
const only = (row: Row, columns: ReadonlySet<string>): Row =>
  Object.fromEntries(Object.entries(row).filter(([name]) => columns.has(name)));

// -- what a memory is called -----------------------------------------------------------------------------------------

type Titled = { id: string; attributes: string; region_number: number | null; summary_line: string };
/** How much of what a thing is called the map is given. */
const TITLE_CHARS = 120;
const TITLED = "m.id, m.attributes, m.region_number, m.summary_line";

const attributes = ({ attributes }: Titled): Record<string, string> => JSON.parse(attributes) as Record<string, string>; // cast: the store keeps an object of texts
const kindOf = (row: Titled): string => attributes(row).kind ?? "memory";

/** The first of what names it that it has: a name it was given, what it is a region or a call of, else what it holds. */
function titleOf(row: Titled): string {
  const { name, path, command, query, pattern, asked, kind = "memory" } = attributes(row);
  const region = row.region_number === null ? "" : `Region ${row.region_number}`;
  return name || path || region || command || query || pattern || asked || row.summary_line || kind;
}

function endOf(db: Store, end: TieEnd): End {
  if ("memory" in end) {
    const row = db.query<Titled, [string]>(`SELECT ${TITLED} FROM memories m WHERE m.id = ?`).get(end.memory);
    return { id: end.memory, title: row === null ? "a memory gone since" : titleOf(row), memory: row && end.memory };
  }
  const row = db
    .query<{ words: string; memory: string | null }, [string]>(
      `SELECT words, (SELECT from_id FROM links WHERE to_id = e.id AND residence = 1 AND forgetting IS NULL LIMIT 1) AS memory
       FROM entries e WHERE e.id = ?`,
    )
    .get(end.entry);
  return { id: end.entry, title: row?.words ?? "an entry gone since", memory: row?.memory ?? null };
}

const tiesOf = (db: Store, ties: Entry["ties"]): Record<string, End[]> =>
  Object.fromEntries(Object.entries(ties).map(([name, ends]) => [name, ends.map((end) => endOf(db, end))]));
