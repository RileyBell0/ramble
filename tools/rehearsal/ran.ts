/**
 * What a run did, as the run itself kept it, for the rehearsal's checks: read from its log, a database (`src/log/log.ts`).
 * Every time is in seconds since the epoch.
 */

import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";

type Line = Record<string, unknown>;

/** A piece of work: when it began and ended (null: still under way). `block`: where a cut's wait for learning is. */
export type Span = Readonly<{ began: number; ended: number | null; block?: unknown }>;

export type Ran = Readonly<{
  /** the calls that have ended, in the order they did: `part`, `model`, `startedAt`, `at` (its end), `kept` (the file of
   * its request and answer), and `refused` or `error` where it was */
  calls(): Line[];
  /** whether the process `pid` of the run has everything at rest */
  atRest(pid: number): boolean;
  /** when each region learned was written */
  learned(): Line[];
  /** each view made: when, and how each memory in it `came` */
  views(): Line[];
  /** the work done since a moment, by kind; a look only where it had something to look at */
  spans(since: number): Readonly<Record<"cut" | "wait" | "onLook" | "landing" | "look" | "region", Span[]>>;
  /** for a jotting call, by its file, the call the last reply of the region it was for came of, by its */
  replyBehind(jotting: string): string | null;
  /** the seconds waited, each time the speaker's wait timed out since a moment */
  timeouts(since: number): number[];
  /** each message that reached a side */
  reached(): { side: string; text: unknown }[];
}>;

/** How long nothing may have changed before a run with nothing under way is taken to be at rest, in ms: a thing that
 * follows another at once has begun by then. */
const STILL = 50;

export function ranIn(run: string): Ran {
  const file = join(run, "log.sqlite");
  const ask = <R>(sql: string, ...args: (string | number)[]): R[] => {
    if (!existsSync(file)) {
      return [];
    }
    const db = new Database(file, { readonly: true });
    try {
      // (a run just starting has it to itself for a moment)
      db.run("PRAGMA busy_timeout = 5000");
      return db.query<R, (string | number)[]>(sql).all(...args);
    } finally {
      db.close();
    }
  };
  let last = { seen: "", at: 0 };

  return {
    calls: () =>
      ask<Line>(
        `SELECT part, model, began AS startedAt, ended AS at, kept, how, error FROM calls
          WHERE ended IS NOT NULL ORDER BY ended, id`,
      ).map(({ how, error, kept, ...line }) => ({
        ...line,
        ...(kept === null ? {} : { kept }),
        ...(how === "refused" ? { refused: error } : how === "failed" ? { error } : {}),
      })),
    atRest: (pid) => {
      const [now] = ask<{ ours: number | null; busy: number; resting: number; seen: string }>(
        `SELECT p.id AS ours,
            (SELECT count(*) FROM doing WHERE ended IS NULL AND id <> p.id AND what <> 'at rest')
              + (SELECT count(*) FROM calls WHERE ended IS NULL) AS busy,
            (SELECT count(*) FROM doing WHERE ended IS NULL AND who = 'thinker' AND what = 'at rest') AS resting,
            (SELECT max(id) FROM doing) || ' ' || (SELECT max(ended) FROM doing) || ' ' ||
              coalesce((SELECT max(id) FROM happened), 0) AS seen
          FROM doing p WHERE p.who = 'run' AND p.ended IS NULL AND json_extract(p.details, '$.pid') = ?`,
        pid,
      );
      if (now === undefined || now.busy > 0 || now.resting === 0) {
        last = { seen: "", at: 0 };
        return false;
      }
      if (now.seen !== last.seen) {
        last = { seen: now.seen, at: Date.now() };
      }
      return Date.now() - last.at >= STILL;
    },
    learned: () => ask<Line>("SELECT at FROM happened WHERE what = 'a region was written' ORDER BY id"),
    views: () =>
      ask<{ at: number; came: string }>(
        `SELECT ended AS at, json_extract(details, '$.came') AS came FROM doing
          WHERE what = 'choosing a view' AND how = 'done' ORDER BY ended`,
      ).map(({ at, came }) => ({ at, came: JSON.parse(came) })),
    spans: (since) => {
      const of = (what: string, and = ""): Span[] =>
        ask<Span>(`SELECT began, ended FROM doing d WHERE what = ? AND began >= ? ${and} ORDER BY id`, what, since);
      return {
        cut: of("making a cut"),
        wait: of("waiting for learning"),
        onLook: of("waiting for the dreamer"),
        landing: of("waiting to write"),
        look: of("a look", "AND EXISTS (SELECT 1 FROM happened h WHERE h.within = d.id AND h.what = 'a look begins')"),
        region: of("learning a region"),
      };
    },
    replyBehind: (jotting) =>
      ask<{ kept: string }>(
        `SELECT made.kept FROM calls jot
          JOIN doing step ON step.id = jot.within
          JOIN doing region ON region.id = step.within
          JOIN doing thought ON thought.what = 'thinking' AND thought.how = 'done' AND thought.ended <= region.began
            AND json_extract(thought.details, '$.block')
              BETWEEN json_extract(region.details, '$.blocks[0]') AND json_extract(region.details, '$.blocks[1]')
          JOIN calls made ON made.within = thought.id AND made.how = 'answered'
          WHERE jot.kept = ? ORDER BY made.id DESC LIMIT 1`,
        jotting,
      )[0]?.kept ?? null,
    timeouts: (since) =>
      ask<{ seconds: number }>(
        `SELECT json_extract(details, '$.seconds') AS seconds FROM happened
          WHERE what = 'its wait timed out' AND at >= ? ORDER BY id`,
        since,
      ).map((one) => one.seconds),
    reached: () =>
      ask<{ side: string; text: unknown }>(
        `SELECT replace(what, 'a message reached the ', '') AS side, json_extract(details, '$.message.text') AS text
          FROM happened WHERE what LIKE 'a message reached the %' ORDER BY id`,
      ),
  };
}
