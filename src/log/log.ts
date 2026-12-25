/**
 * The run's log: what each part was doing and what happened, in a database of its own, `log.sqlite` in the run's folder.
 * It is for the console and whoever looks into a run: no model is shown it, and it is not the memory store.
 *
 * There is one, for the run this process is (`openLog`), and any file writes to it: `const log = logFor("learning")` at
 * its top, and then two things to say:
 *
 *   during("filing", {}, work)            I am doing this, around the work itself (and, last, what it came to)
 *   happened("a view was made", {...})    this happened
 *
 * Either may carry any details, kept as JSON. What is said inside a piece of work is part of it, with nothing passed
 * along: a model call sits within "filing", which sits within "learning a region". So what is under way is
 *
 *   SELECT who, what, unixepoch('subsec') - began AS seconds FROM doing WHERE ended IS NULL
 *
 * and what a thing was made of is every row whose `within` is its id.
 */

import { Database } from "bun:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HeardEnd } from "../driver/driver.ts";
import { machineNow } from "../lib/dates.ts";

const LOG_FILE = "log.sqlite";
/** Each model call's request and answer, a file each: too big for the database. */
const CALLS_FOLDER = "calls";

const SCHEMA = `
  -- each thing done, begun and ended. ended, how: null while it is under way
  CREATE TABLE IF NOT EXISTS doing (
    id INTEGER PRIMARY KEY,
    within INTEGER REFERENCES doing (id),  -- what it is part of
    who TEXT NOT NULL,                     -- the part doing it
    what TEXT NOT NULL,
    began REAL NOT NULL,
    ended REAL,
    seconds REAL GENERATED ALWAYS AS (ended - began),
    how TEXT,                              -- done, stopped, failed, or left (its process ended first)
    error TEXT,
    details TEXT NOT NULL                  -- JSON
  );
  -- each thing that happened, at a moment
  CREATE TABLE IF NOT EXISTS happened (
    id INTEGER PRIMARY KEY,
    within INTEGER REFERENCES doing (id),
    who TEXT NOT NULL,
    what TEXT NOT NULL,
    at REAL NOT NULL,
    details TEXT NOT NULL
  );
  -- each call to a model, the embedder or the state reader
  CREATE TABLE IF NOT EXISTS calls (
    id INTEGER PRIMARY KEY,
    within INTEGER REFERENCES doing (id),
    part TEXT NOT NULL,
    began REAL NOT NULL,
    ended REAL,
    seconds REAL GENERATED ALWAYS AS (ended - began),
    how TEXT,                              -- answered, refused, failed, or left
    error TEXT,
    model TEXT,
    host TEXT,
    tokens_in INTEGER,                     -- those not read from a cache
    cache_read INTEGER,
    cache_write INTEGER,
    tokens_out INTEGER,
    reasoning INTEGER,                     -- of tokens_out
    usd REAL,
    kept TEXT,                             -- the file its request and answer are in
    details TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS doing_within ON doing (within);
  CREATE INDEX IF NOT EXISTS doing_going ON doing (id) WHERE ended IS NULL;
  CREATE INDEX IF NOT EXISTS happened_within ON happened (within);
  CREATE INDEX IF NOT EXISTS calls_within ON calls (within);
`;

type Details = Readonly<Record<string, unknown>>;

/** The log as one part has it. */
export type Log = Readonly<{
  /** `work`, logged as it begins and ends, and how. `cameTo`: what its result adds to its details. */
  during<T>(what: string, details: Details, work: () => Promise<T>, cameTo?: (result: T) => Details): Promise<T>;
  happened(what: string, details?: Details): void;
}>;

/** The log of the run this process is (null: none is open, as in a test, and nothing is logged). */
let open: Writer | null = null;
/** The thing under way that whatever runs now is part of. */
const under = new AsyncLocalStorage<number>();

/** The run's log opened, once, as its process begins; `closeLog` as it ends. */
export function openLog(run: string): void {
  open = writerIn(run);
}

/** This process ends, with how and what came of it: what is still under way is left, and the log closed. */
export function closeLog(how: string, cameTo: Details): void {
  open?.close(how, cameTo);
  open = null;
}

/** The log for `who`, a part: made once at the top of a file, and written to wherever that file runs. */
export function logFor(who: string): Log {
  return {
    during: async (what, details, work, cameTo) => {
      if (open === null) {
        return work();
      }
      const to = open;
      const id = to.begin(within(to), who, what, details);
      try {
        const result = await under.run(id, work);
        if (cameTo !== undefined) {
          to.tell(id, { ...details, ...cameTo(result) });
        }
        to.end(id, "done");
        return result;
      } catch (error) {
        const stopped = error instanceof Error && error.name === "AbortError";
        to.end(id, stopped ? "stopped" : "failed", stopped ? null : said(error));
        throw error;
      }
    },
    happened: (what, details = {}) => open?.happened(within(open), who, what, details),
  };
}

/** `run`, made so that what it begins is part of nothing now under way: for a thing that sets off work of its own. */
export function apart<A extends unknown[], R>(run: (...args: A) => R): (...args: A) => R {
  return (...args) => under.exit(() => run(...args));
}

/** A call begun by `part` -> what is told how it ended, and gives the file its request and answer are kept in. */
export function logCall(part: string): (call: Parameters<HeardEnd>[0]) => string | null {
  return open?.call(within(open), part) ?? (() => null);
}

/** What is said now is part of this: the thing under way, else the process itself. */
const within = (to: Writer): number => under.getStore() ?? to.process;

// -- the database ----------------------------------------------------------------------------------------------------

type Writer = ReturnType<typeof writerIn>;

function writerIn(run: string) {
  mkdirSync(join(run, CALLS_FOLDER), { recursive: true });
  const db = new Database(join(run, LOG_FILE), { create: true });
  // (waits its turn where another has it, from its first command on; read while it is written, and written without
  // waiting on the disk)
  db.run("PRAGMA busy_timeout = 5000");
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA synchronous = NORMAL");
  db.run(SCHEMA);

  const begins = db.query<{ id: number }, [number | null, string, string, number, string]>(
    "INSERT INTO doing (within, who, what, began, details) VALUES (?, ?, ?, ?, ?) RETURNING id",
  );
  const tells = db.query("UPDATE doing SET details = ? WHERE id = ?");
  const ends = db.query("UPDATE doing SET ended = ?, how = ?, error = ? WHERE id = ? AND ended IS NULL");
  const happens = db.query("INSERT INTO happened (within, who, what, at, details) VALUES (?, ?, ?, ?, ?)");
  const calls = db.query<{ id: number }, [number, string, number]>(
    "INSERT INTO calls (within, part, began, details) VALUES (?, ?, ?, '{}') RETURNING id",
  );
  const callEnds = db.query(
    `UPDATE calls SET ended = ?, how = ?, error = ?, model = ?, host = ?, tokens_in = ?, cache_read = ?,
      cache_write = ?, tokens_out = ?, reasoning = ?, usd = ?, kept = ?, details = ? WHERE id = ?`,
  );
  const begin = (within: number | null, who: string, what: string, details: Details): number =>
    begins.get(within, who, what, machineNow(), JSON.stringify(details))?.id ?? 0;
  /** what is under way left, as its process ends or by the next where it was killed */
  const leave = (): void => {
    for (const table of ["doing", "calls"]) {
      db.query(`UPDATE ${table} SET ended = ?, how = 'left' WHERE ended IS NULL`).run(machineNow());
    }
  };
  leave();
  const ours = begin(null, "run", "a process of the run", { pid: process.pid });

  return {
    /** this process's own row, which all it does is within */
    process: ours,
    begin,
    tell: (id: number, details: Details): void => void tells.run(JSON.stringify(details), id),
    end: (id: number, how: string, error: string | null = null): void => void ends.run(machineNow(), how, error, id),
    happened: (within: number, who: string, what: string, details: Details): void =>
      void happens.run(within, who, what, machineNow(), JSON.stringify(details)),
    call: (within: number, part: string) => {
      const id = calls.get(within, part, machineNow())?.id ?? 0;
      return ({ used, model, sent, answer, refused, error, ...details }: Parameters<HeardEnd>[0]): string | null => {
        const kept = sent === undefined ? null : keep(run, id, part, { sent, answer });
        callEnds.run(
          machineNow(),
          error !== undefined ? "failed" : refused !== undefined ? "refused" : "answered",
          error ?? refused ?? null,
          used?.model ?? model ?? null,
          used?.host ?? null,
          used?.in ?? null,
          used?.cacheRead ?? null,
          used?.cacheWrite ?? null,
          used?.out ?? null,
          used?.reasoning ?? null,
          used?.usd ?? null,
          kept,
          JSON.stringify({ ...details, id: used?.id, queued: used?.queued }),
          id,
        );
        return kept;
      };
    },
    close: (how: string, cameTo: Details): void => {
      tells.run(JSON.stringify({ pid: process.pid, ...cameTo }), ours);
      ends.run(machineNow(), how, null, ours);
      leave();
      db.close();
    },
  };
}

/** A call's request and answer written to a file of its own, gzipped -> its name in the run's folder. */
function keep(run: string, id: number, part: string, exchange: Readonly<{ sent: unknown; answer: unknown }>): string {
  const when = new Date().toISOString().replace(/[:.]/g, "-");
  const name = join(CALLS_FOLDER, `${when}-${String(id).padStart(5, "0")}-${part.replaceAll(" ", "-")}.json.gz`);
  writeFileSync(join(run, name), Bun.gzipSync(JSON.stringify(exchange)));
  return name;
}

const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));
