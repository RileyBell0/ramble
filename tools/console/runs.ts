/**
 * The chats, and what each has written: its messages, its log and its model calls. Everything here only reads.
 *
 * A chat is a folder under the runs folder: `<id>/run/` is the run's own (`src/start.ts` says what is in it), and
 * `<id>/chat.json` beside it the console's own note of it (its name, whether its models are the stand-in's).
 */

import { Database, type SQLQueryBindings } from "bun:sqlite";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { SharedChat } from "../../src/config.ts";
import { broughtFrom } from "./came.ts";
import { looksIn, partsOf, sharesOf } from "./sent-parts.ts";
import type {
  Call,
  Chat,
  Details,
  Doing,
  Happened,
  InView,
  LogPage,
  Look,
  Message,
  Shares,
  Span,
  Spent,
  Wrote,
} from "./types.ts";

export class Refused extends Error {}

/** Beside a chat whose memory began as a copy: when each region copied had been written. */
export const WRITTEN = "written.json";

export type Note = { name?: string; pinned?: boolean; standIn?: boolean; from?: string };

export function createRuns(runs: string, driving: (id: string) => { pausing: boolean } | null) {
  const folderOf = (id: string): string => {
    // (a name the page sends is a folder's here, and nothing else)
    if (!/^[\w-]+$/.test(id) || !existsSync(join(runs, id, "run"))) {
      throw new Refused(`there is no chat ${id}`);
    }
    return join(runs, id, "run");
  };
  /** what a chat is called: its given name, else how it begins */
  const nameOf = (id: string): string => noteOf(id).name ?? startOfChat(folderOf(id)) ?? id;
  /** the harnesses it shares its chat with, by their chats' ids (null: none) */
  const sharedOf = (id: string): Chat["shared"] => {
    const { shared } = configOf(folderOf(id));
    return shared === undefined
      ? null
      : { name: shared.name, with: shared.with.map(({ name, run }) => ({ id: basename(dirname(run)), name })) };
  };
  const noteOf = (id: string): Note => (jsonIn(join(runs, id, "chat.json")) ?? {}) as Note; // cast: this console's own file

  // -- the log ---------------------------------------------------------------------------------------------------------
  const logs = new Map<string, Database>();
  /** the chat's log, opened to read (null: it has none yet) */
  const logOf = (id: string): Database | null => {
    const path = join(folderOf(id), "log.sqlite");
    let log = logs.get(id);
    if (log === undefined) {
      if (!existsSync(path)) {
        return null;
      }
      log = new Database(path, { readonly: true });
      log.run("PRAGMA busy_timeout = 2000");
      logs.set(id, log);
    }
    return log;
  };
  const rows = <T>(id: string, sql: string, ...values: SQLQueryBindings[]): T[] => {
    try {
      return (
        logOf(id)
          ?.query<T, SQLQueryBindings[]>(sql)
          .all(...values) ?? []
      );
    } catch (error) {
      // (a log just made has no tables for a moment)
      if (error instanceof Error && /no such table/.test(error.message)) {
        return [];
      }
      throw error;
    }
  };
  const withDetails = <T extends { details: string }>(row: T): Omit<T, "details"> & { details: Details } => ({
    ...row,
    details: JSON.parse(row.details) as Details, // cast: the log keeps an object
  });

  /** whether a view asked for is still to be made: none has been since */
  const viewAsked = (id: string): boolean =>
    rows(
      id,
      `SELECT 1 FROM happened h WHERE h.what = 'a new view was asked for'
         AND NOT EXISTS (SELECT 1 FROM doing WHERE what = 'choosing a view' AND how = 'done' AND ended >= h.at) LIMIT 1`,
    ).length > 0;

  function chat(id: string): Chat {
    const run = folderOf(id);
    const note = noteOf(id);
    const config = configOf(run);
    const lines = messagesIn(join(run, "chat.jsonl"));
    const ended = jsonIn(join(run, "ended.json")) as (End & { at: number }) | null; // cast: as `src/run.ts` writes it
    const [process_] = rows<{ pid: number }>(
      id,
      "SELECT json_extract(details, '$.pid') AS pid FROM doing WHERE within IS NULL AND ended IS NULL ORDER BY id DESC LIMIT 1",
    );
    const ours = driving(id);
    const going = ours !== null || (process_ !== undefined && isRun(process_.pid));
    const begun = rows<{ n: number }>(id, "SELECT count(*) AS n FROM doing")[0]?.n ?? 0;
    return {
      id,
      name: nameOf(id),
      folder: config.folder ?? "",
      standIn: note.standIn === true,
      zone: config.time_zone ?? "UTC",
      state: going ? "going" : ended?.how === "failed" ? "failed" : ended === null && begun === 0 ? "new" : "paused",
      why: going ? null : whyEnded(ended, begun),
      ...(rows<{ usd: number; claudeUsd: number }>(id, `SELECT ${SPENT} FROM calls`)[0] ?? { usd: 0, claudeUsd: 0 }),
      moved: Math.max(
        lines.at(-1)?.at ?? 0,
        ended?.at ?? 0,
        going ? Date.now() / 1000 : 0,
        rows<{ at: number }>(id, "SELECT began AS at FROM doing ORDER BY id DESC LIMIT 1")[0]?.at ?? 0,
      ),
      ours: ours !== null,
      pausing: ours?.pausing ?? false,
      viewAsked: ours !== null && viewAsked(id),
      // (it may have been deleted since)
      from:
        note.from === undefined ? null : existsSync(join(runs, note.from)) ? nameOf(note.from) : "a chat deleted since",
      pinned: note.pinned === true,
      shared: sharedOf(id),
      internal:
        config.speaker !== false || messagesIn(join(run, "messages.jsonl")).some((one) => one.in === "internal_chat"),
    };
  }

  /** a chat that cannot be read, named and said so, so that the others still show */
  const listed = (id: string): Chat => {
    try {
      return chat(id);
    } catch (error) {
      const why = `It could not be read: ${error instanceof Error ? error.message : error}`;
      const none = {
        folder: "unreadable",
        standIn: true,
        zone: "UTC",
        usd: 0,
        claudeUsd: 0,
        moved: 0,
        ours: false,
        pausing: false,
        viewAsked: false,
        from: null,
        internal: false,
        pinned: false,
        shared: null,
      };
      return { id, name: id, state: "failed", why, ...none };
    }
  };

  /** these things and everything within them, with their calls and what happened in them (and `beside`), by `until` */
  const madeOf = (id: string, ids: number[], beside: number[], until = 1e12): Omit<LogPage, "more"> => {
    const all =
      "WITH RECURSIVE it(id) AS (SELECT value FROM json_each(?) UNION SELECT d.id FROM doing d JOIN it ON d.within = it.id)";
    const from = JSON.stringify(ids);
    return {
      doing: rows<Doing & { details: string }>(
        id,
        `${all} SELECT id, within, who, what, began, ended, how, error, details FROM doing WHERE id IN it AND began <= ? ORDER BY id`,
        from,
        until,
      ).map((row) => lighter(withDetails(row))),
      happened: rows<Happened & { details: string }>(
        id,
        `${all} SELECT id, within, who, what, at, details FROM happened
         WHERE at <= ? AND what <> 'its numbers' AND (within IN it OR id IN (SELECT value FROM json_each(?))) ORDER BY id`,
        from,
        until,
        JSON.stringify(beside),
      ).map(withDetails),
      calls: rows<Call & { details: string }>(
        id,
        `${all} SELECT ${CALL} FROM calls WHERE within IN it AND began <= ? ORDER BY id`,
        from,
        until,
      ).map(withDetails),
    };
  };

  /** a call's request and its answer, exactly as they went */
  const wentIn = (id: string, kept: string | null): { sent: unknown; answer: unknown } => {
    const file = kept === null ? null : join(folderOf(id), "calls", basename(kept));
    const text =
      file === null || !existsSync(file) ? "{}" : new TextDecoder().decode(Bun.gunzipSync(readFileSync(file)));
    const { sent = null, answer = null } = JSON.parse(text) as { sent?: unknown; answer?: unknown }; // cast: as the log keeps it
    return { sent, answer };
  };
  /** (a call's request never changes once it is kept) */
  const shares = new Map<string, Shares>();
  const views = new Map<string, InView>();

  return {
    folderOf,
    /** rows of the chat's log */
    rows,
    noteOf,
    nameOf,
    sharedOf,
    /** the highest number a message of the chat has, taken or not */
    highest: (id: string): number =>
      Math.max(
        0,
        ...["messages.jsonl", "chat.jsonl"]
          .flatMap((file) => messagesIn(join(folderOf(id), file)))
          .map((one) => Number(one.cid?.slice(1)) || 0),
      ),
    logOf,
    chat,
    list: (): Chat[] =>
      readdirSync(runs)
        .filter((id) => /^[\w-]+$/.test(id) && existsSync(join(runs, id, "run", "config.toml")))
        .filter((id) => existsSync(join(runs, id, "chat.json")) || existsSync(join(runs, id, "run", "log.sqlite")))
        .map(listed)
        .toSorted((a, b) => b.moved - a.moved),
    /** the log let go, before its chat is deleted */
    close(id: string): void {
      logs.get(id)?.close();
      logs.delete(id);
    },

    /** changes whenever the chat has written anything */
    version(id: string): string {
      const run = folderOf(id);
      const [log] = rows<{ v: string }>(
        id,
        `SELECT (SELECT coalesce(max(id), 0) FROM doing) || '.' || (SELECT count(*) FROM doing WHERE ended IS NULL) || '.' ||
           (SELECT coalesce(max(id), 0) FROM happened) || '.' || (SELECT coalesce(max(id), 0) FROM calls) || '.' ||
           (SELECT count(*) FROM calls WHERE ended IS NULL) AS v`,
      );
      const size = (file: string): number => statSync(join(run, file), { throwIfNoEntry: false })?.size ?? 0;
      return [log?.v, size("chat.jsonl"), size("messages.jsonl"), chat(id).state, driving(id)?.pausing].join("-");
    },

    /** the chat's messages, and all that passed between the speaker and the thinker. One just typed is in the chat's own
     * file before the run has taken it. What has no number of its own (a message passed on, things shared, the thinker
     * coming to rest) is in the log alone. */
    messages(id: string): Message[] {
      const run = folderOf(id);
      const taken = messagesIn(join(run, "messages.jsonl"));
      const known = new Set(taken.map((one) => one.id));
      const waiting = messagesIn(join(run, "chat.jsonl")).filter((one) => !known.has(one.id));
      const reached = [
        ...rows<{ at: number; what: string; message: string }>(
          id,
          `SELECT at, what, json_extract(details, '$.message') AS message FROM happened
           WHERE what IN ('a message reached the thinker', 'a message reached the speaker') ORDER BY id`,
        ).map(({ at, what, message }): Reached => {
          const side = what.endsWith("speaker") ? "speaker" : "thinker";
          return { at, side, message: JSON.parse(message) as Message }; // cast: as the run logs it
        }),
      ];
      const speakers = new Set<string>();
      const between = reached.flatMap(({ at, side, message }, n): Message[] => {
        const inner = { ...message, id: `${message.id} ${n}`, in: "internal_chat" as const };
        if (side === "speaker") {
          speakers.add(message.id);
          return message.kind === "rested" || message.shared !== undefined ? [inner] : [];
        }
        // (with no speaker in the chat, a person's message reaches the thinker itself)
        const passed =
          message.kind === "message" &&
          message.in === "chat" &&
          (message.from === "speaker" || speakers.has(message.id));
        return passed
          ? [{ ...inner, from: "speaker", at, passedOn: { id: message.id, from: message.from, at: message.at } }]
          : [];
      });
      // (one in a shared chat has its number already, but none shown until it is taken)
      const typed = waiting.map(({ cid: _, ...one }) => ({ ...one, in: "chat" as const }));
      return [...taken.filter((one) => one.kind !== "rested"), ...typed, ...between].toSorted((a, b) => a.at - b.at);
    },

    /** what some parts did, newest last: the last `limit` things begun by `until`, with all that each was made of, and
     * what happened to those parts between them (a message reaching one) */
    log(id: string, { who, until, limit }: { who: string[]; until: number; limit: number }): LogPage {
      const names = who.map(() => "?").join(", ");
      const roots = rows<{ id: number; began: number }>(
        id,
        `SELECT d.id, d.began FROM doing d JOIN doing p ON p.id = d.within
         WHERE d.who IN (${names}) AND p.within IS NULL AND d.began <= ? ORDER BY d.id DESC LIMIT ?`,
        ...who,
        until,
        limit + 1,
      );
      const shown = roots.slice(0, limit);
      const more = roots.length > limit;
      const beside = rows<{ id: number }>(
        id,
        `SELECT h.id FROM happened h JOIN doing p ON p.id = h.within
         WHERE h.at BETWEEN ? AND ? AND ((p.within IS NULL AND h.who IN (${names})) OR h.what IN (${names}))`,
        more ? (shown.at(-1)?.began ?? 0) : 0,
        until,
        ...who,
        ...who.map((one) => `a message reached the ${one}`),
      );
      return {
        ...madeOf(
          id,
          shown.map((one) => one.id),
          beside.map((one) => one.id),
          until,
        ),
        more,
      };
    },
    /** one thing done, with all it was made of */
    step: (id: string, step: number): LogPage => ({ ...madeOf(id, [step], []), more: false }),
    /** each time memory was chosen for the thinker: a view, a small look, a cue's */
    looks: (id: string): Look[] =>
      rows<Look>(
        id,
        `SELECT id, what, began, ended, json_array_length(details, '$.came') AS came FROM doing
         WHERE who = 'curator' AND json_array_length(details, '$.came') > 0 ORDER BY id`,
      ),
    /** what one of them brought, and how it came by each */
    came: (id: string, look: number): Details[] =>
      rows<{ came: string }>(
        id,
        "SELECT json_extract(details, '$.came') AS came FROM doing WHERE id = ?",
        look,
      ).flatMap(
        ({ came }) => JSON.parse(came) as Details[], // cast: as the curator logs it
      ),

    /** what the thinker had of memory in its last request by then (null: none is on record) */
    inView(id: string, at: number): InView | null {
      const [last] = rows<{ call: number; kept: string; began: number }>(
        id,
        "SELECT id AS call, kept, began FROM calls WHERE part = 'thinker' AND kept IS NOT NULL AND began <= ? ORDER BY id DESC LIMIT 1",
        at,
      );
      if (last === undefined) {
        return null;
      }
      const key = `${id} ${last.call}`;
      const had = views.get(key);
      if (had !== undefined) {
        return had;
      }
      const zone = configOf(folderOf(id)).time_zone ?? "UTC";
      const time = new Intl.DateTimeFormat("en-GB", { timeZone: zone, timeStyle: "medium" });
      const looks = looksIn(partsOf(wentIn(id, last.kept).sent), this.looks(id), last.began, (then) =>
        time.format(then * 1000),
      );
      const came = looks.flatMap((look) => (look === null ? [] : this.came(id, look.id)));
      const found = { began: last.began, ...broughtFrom(came) };
      views.set(key, found);
      return found;
    },

    /** when each region's learning was written into the store, by its memory's id: from the log, and for a memory that
     * began as a copy of another chat's, from what was written down as it was copied */
    written: (id: string): Map<string, number> =>
      new Map([
        ...((jsonIn(join(runs, id, WRITTEN)) ?? []) as [string, number][]), // cast: this console's own file
        ...rows<{ region: string; at: number }>(
          id,
          `SELECT json_extract(m.value, '$.id') AS region, h.at FROM happened h, json_each(h.details, '$.memories') m
           WHERE h.what = 'a region was written' AND json_extract(m.value, '$.experience') IS NOT NULL`,
        ).map(({ region, at }): [string, number] => [region, at]),
      ]),
    /** whether a process has opened the chat's log */
    opened: (id: string, pid: number): boolean =>
      rows(id, "SELECT 1 FROM doing WHERE within IS NULL AND json_extract(details, '$.pid') = ?", pid).length > 0,

    /** the files each side wrote with its tools, the newest first (one a tool refused is no source, and is not here) */
    wrote: (id: string): Wrote[] =>
      rows<Wrote>(
        id,
        `SELECT id AS step, who, json_extract(details, '$.tool') AS tool, json_extract(details, '$.arguments.path') AS path, began AS at
         FROM doing WHERE what = 'running a call' AND json_extract(details, '$.tool') IN ('write', 'edit', 'note')
           AND json_extract(details, '$.arguments.path') IS NOT NULL
           AND json_extract(details, '$.result.source') IS NOT NULL ORDER BY id DESC LIMIT 300`,
      ),

    /** every thing done, by its times alone */
    spans: (id: string): Span[] =>
      rows<Span>(id, "SELECT id, within, who, what, began, ended, how FROM doing ORDER BY id"),

    /** what is under way now */
    underWay: (id: string): Span[] =>
      rows<Span>(
        id,
        "SELECT id, within, who, what, began, ended, how FROM doing WHERE ended IS NULL AND within IS NOT NULL ORDER BY id",
      ),

    calls: (
      id: string,
      { part, how, before, until }: { part: string; how: string; before: number; until: number },
    ): Call[] =>
      rows<Call & { details: string }>(
        id,
        `SELECT ${CALL} FROM calls WHERE id < ? AND began <= ? AND (? = '' OR part = ?) AND (? = '' OR how = ?) ORDER BY id DESC LIMIT 200`,
        before,
        until,
        part,
        part,
        how,
        how,
      ).map(withDetails),

    spent: (id: string, until: number): Spent[] =>
      rows<Spent>(
        id,
        `SELECT part, count(*) AS calls, count(*) FILTER (WHERE how IN ('failed', 'refused')) AS failed,
           ${SPENT}, total(${IN}) AS tokens_in, total(cache_read) AS cache_read,
           total(tokens_out) AS tokens_out, total(seconds) AS seconds
         FROM calls WHERE began <= ? GROUP BY part ORDER BY total(usd) DESC, seconds DESC`,
        until,
      ),

    /** a call, with its request and its answer exactly as they went (null: none was kept, as for an embedding) */
    call(id: string, call: number): { call: Call; sent: unknown; answer: unknown } {
      const [row] = rows<Call & { details: string; kept: string | null }>(
        id,
        `SELECT ${CALL}, kept FROM calls WHERE id = ?`,
        call,
      );
      if (row === undefined) {
        throw new Refused(`there is no call ${call}`);
      }
      const { kept, ...rest } = row;
      return { call: withDetails(rest), ...wentIn(id, kept) };
    },

    /**
     * What the numbers a call was shown stood for, by the store's ids, as the harness logged them (null: it did not).
     * Learning and the dreamer say theirs within each region and area; the thinker's are one list for the whole run,
     * read up to the call. (A summary has numbers of its own, not logged: its memory is drawn alone.) `step`: the same
     * for a thing done, in place of a call.
     */
    numbers(id: string, call: number | null, step: number | null): Map<string, string> | null {
      const [of] =
        call === null
          ? rows<{ within: number | null; until: number | null }>(
              id,
              "SELECT id AS within, ended AS until FROM doing WHERE id = ?",
              step,
            )
          : rows<{ within: number | null; until: number | null }>(
              id,
              "SELECT within, ended AS until FROM calls WHERE id = ?",
              call,
            );
      const told = rows<{ who: string; details: string; inside: number }>(
        id,
        `WITH RECURSIVE over(id, who, what, within) AS (SELECT id, who, what, within FROM doing WHERE id = ?1
           UNION ALL SELECT d.id, d.who, d.what, d.within FROM doing d JOIN over ON d.id = over.within)
         SELECT who, details, within IN (SELECT id FROM over) AS inside FROM happened
         WHERE what = 'its numbers' AND at <= ?2 AND NOT EXISTS (SELECT 1 FROM over WHERE what = 'summarising')
           AND (within IN (SELECT id FROM over) OR (who = 'thinker' AND 'thinker' IN (SELECT who FROM over)))
         ORDER BY id`,
        of?.within ?? null,
        of?.until ?? 1e12,
      );
      // (a dreamer's or learning's own come within the thing asked of, and say all there is)
      const own = told.filter((one) => one.inside === 1 && one.who !== "thinker");
      let numbers: Map<string, string> | null = null;
      for (const { details } of own.length > 0 ? own : told) {
        const { afresh, given, freed } = JSON.parse(details) as { afresh: boolean; given: object; freed: string[] }; // cast: as the harness logs it
        numbers = afresh || numbers === null ? new Map() : numbers;
        for (const number of freed) {
          numbers.delete(number);
        }
        for (const [number, stands] of Object.entries(given)) {
          numbers.set(number, stands);
        }
      }
      return numbers;
    },

    /** how much of what a call was sent is of each kind (none: its text was not kept) */
    shares(id: string, call: number): Shares {
      const key = `${id} ${call}`;
      const had = shares.get(key);
      if (had !== undefined) {
        return had;
      }
      const [row] = rows<{ kept: string | null }>(id, "SELECT kept FROM calls WHERE id = ?", call);
      const found = sharesOf(partsOf(wentIn(id, row?.kept ?? null).sent));
      if (found.length > 0) {
        shares.set(key, found);
      }
      return found;
    },
  };
}

export type Runs = ReturnType<typeof createRuns>;

/** What calls spent on OpenRouter, and on Claude. (The parts run on this machine cost nothing, so what is not Claude's is
 * OpenRouter's.) */
const SPENT = `total(usd) FILTER (WHERE model NOT LIKE 'claude-%') AS usd,
  total(usd) FILTER (WHERE model LIKE 'claude-%') AS claudeUsd`;

/** All that a call was sent, in tokens. (Claude's own count leaves out what it wrote to its cache; OpenRouter's has it.) */
const IN = `(coalesce(tokens_in, 0) + coalesce(cache_read, 0) + iif(model LIKE 'claude-%', coalesce(cache_write, 0), 0))`;
const CALL = `id, within, part, began, ended, how, error, model, host, ${IN} AS tokens_in, cache_read, cache_write, tokens_out, reasoning, usd, details`;

/** How a run ended, and by which of its parts. */
type End = { how: string; by?: string | null; why: string };
/** Why a chat is not going, where it was not simply paused. */
function whyEnded(ended: End | null, begun: number): string | null {
  if (ended === null) {
    return begun === 0 ? null : "Its process ended without saving. Carrying on goes back to its last save.";
  }
  const paused = ended.how === "paused as asked";
  return paused && ended.why.startsWith("SIG")
    ? null
    : `${paused ? "Paused" : ended.how === "failed" ? "Failed" : `Refused${ended.by ? ` (the ${ended.by})` : ""}`}: ${ended.why}`;
}

/** A reply without what the page never shows of it: the provider's own form, and the examples made for it. */
function lighter(row: Doing): Doing {
  const reply = row.details.reply;
  if (typeof reply !== "object" || reply === null || Array.isArray(reply)) {
    return row;
  }
  const { native: _, examples: __, ...rest } = reply as Details; // cast: an object, checked
  return { ...row, details: { ...row.details, reply: rest } };
}

/** What this console reads of a run's config as it is written (`src/config.ts` checks it as a run starts). `speaker`:
 * false, a chat with none. */
type ConfigWritten = {
  folder?: string;
  time_zone?: string;
  speaker?: unknown;
  shared?: SharedChat;
};
export const configOf = (run: string): ConfigWritten =>
  Bun.TOML.parse(readFileSync(join(run, "config.toml"), "utf8")) as ConfigWritten; // cast: read for the keys that are text

/** The lines of a file, each JSON. (One being written has no end yet.) */
function linesOf(file: string): unknown[] {
  return existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .slice(0, -1)
        .filter((one) => one !== "")
        .map((one): unknown => JSON.parse(one))
    : [];
}
const messagesIn = (file: string): Message[] => linesOf(file) as Message[]; // cast: as the run and this console write it

/** A message as it reached a side. */
type Reached = { at: number; side: "thinker" | "speaker"; message: Message };

export function jsonIn(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** Whether a process is there and is a run (its number may since be another program's). */
const isRun = (pid: number): boolean =>
  Bun.spawnSync(["ps", "-o", "command=", "-p", String(pid)])
    .stdout.toString()
    .includes("run.ts");

/** How a chat begins, which is what it is called where it was given no name. */
export function startOfChat(run: string): string | null {
  const first = messagesIn(join(run, "chat.jsonl")).find((one) => one.kind === "message")?.text;
  return first === undefined ? null : firstWords(first);
}

const firstWords = (text: string): string => {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length <= 60 ? line : `${line.slice(0, 57).trimEnd()}…`;
};
