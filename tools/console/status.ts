/**
 * What the whole harness is doing: each part's work now, what waits and for what, and the runs of learning, of first
 * looks and of the dreamer, each in a line. What was done is read from the chat's log; what is still to do, from its
 * save, by the harness's own rules for what is due.
 */

import { readFileSync, statSync } from "node:fs";
import { settledBefore } from "../../src/curator/recent-history.ts";
import { LOOK_EVERY } from "../../src/dreamer/create-dreamer.ts";
import { cadenceOn } from "../../src/dreamer/marks.ts";
import { machineNow } from "../../src/lib/dates.ts";
import { type Saved, savedFrom, saveFileIn } from "../../src/saved.ts";
import {
  CHAIN_CHARS,
  regionsThatCouldLeave,
  sizeOf,
  type Thinking,
  thoughtPast,
  VIEW_EVERY,
  workSinceView,
} from "../../src/thinker/room.ts";
import { newlyMet, regionsOf } from "../../src/work/work.ts";
import type { Memories } from "./memory.ts";
import { Refused, type Runs } from "./runs.ts";
import type { Divided, DreamArea, DreamLook, FirstLookRow, LearnRun, Now, Queue, Status } from "./types.ts";

/** How long before its last call something that went wrong is still shown, in seconds, and how many. */
const LATELY = 30 * 60;
const TROUBLES = 6;

/** What the log calls a further pass that a look proposed. */
const FOLLOW_UP = "a follow-up";

/** Every thing done within each thing called `?`, by the one it is within. */
const WITHIN = `WITH RECURSIVE it(id, root) AS (SELECT id, id FROM doing WHERE what = ?
  UNION ALL SELECT d.id, it.root FROM doing d JOIN it ON d.within = it.id)`;

export function createStatus(runs: Runs, memories: Memories) {
  const { rows, folderOf } = runs;

  /** What each thing called this cost, by its id. */
  const spentOn = (id: string, what: string): Map<number, number> =>
    new Map(
      rows<{ root: number; usd: number }>(
        id,
        `${WITHIN} SELECT it.root, total(usd) AS usd FROM calls JOIN it ON calls.within = it.id GROUP BY it.root`,
        what,
      ).map(({ root, usd }) => [root, usd]),
    );

  const saves = new Map<string, { of: string; saved: Saved }>();
  /** where the run saved it had got to (null: it has saved nothing) */
  function savedOf(id: string): Saved | null {
    const file = saveFileIn(folderOf(id));
    const found = statSync(file, { throwIfNoEntry: false });
    if (found === undefined) {
      return null;
    }
    const of = `${found.mtimeMs} ${found.size}`;
    const had = saves.get(id);
    if (had?.of === of) {
      return had.saved;
    }
    const saved = savedFrom(JSON.parse(readFileSync(file, "utf8")));
    saves.set(id, { of, saved });
    return saved;
  }

  function queueOf(id: string): Queue | null {
    const saved = savedOf(id);
    if (saved === null) {
      return null;
    }
    const { thinking } = saved.thinker;
    const { background, messages } = saved;
    const going = new Set(
      rows<{ region: number }>(
        id,
        "SELECT json_extract(details, '$.region') AS region FROM doing WHERE what = 'learning a region' AND ended IS NULL",
      ).map((one) => one.region),
    );
    // (none of them said to be looked at: what is asked is which have not finished)
    const looks = newlyMet(thinking, background, new Set());
    return {
      regions: regionsOf(thinking, background).map((region, n) => {
        const looking = looks.filter((one) => one.at < region.to).length;
        const waits = going.has(region.number)
          ? null
          : !thoughtPast(region, thinking)
            ? "the thinker to work past it"
            : looking > 0
              ? `${looking} first ${looking === 1 ? "look" : "looks"}`
              : n > 0
                ? "the region before it"
                : "its turn";
        return { region: region.number, waits };
      }),
      looks: looks.map((one) => namedBy(one.key)),
      dreamer: dreamerIn(id, thinking),
      messages: { thinker: messages.waiting.thinker.length, speaker: messages.waiting.speaker.length },
      left: thinking.left,
    };
  }
  function dreamerIn(id: string, thinking: Thinking): Queue["dreamer"] {
    try {
      return memories.reading(id, (db) => ({
        settled: cadenceOn(db, machineNow).since(settledBefore(db, thinking)),
        every: LOOK_EVERY,
      }));
    } catch (error) {
      // (it has no memory yet, or it is being written to just now)
      if (error instanceof Refused) {
        return null;
      }
      throw error;
    }
  }

  /** the thinking in the thinker's context as it is now, by the regions it is divided into (null: nothing is saved) */
  function dividedOf(id: string): Divided | null {
    const saved = savedOf(id);
    const queue = queueOf(id);
    if (saved === null || queue === null) {
      return null;
    }
    const { thinking } = saved.thinker;
    const { context, regions, left } = thinking;
    const within = (from: number, to?: number) => {
      const blocks = context.blocks.slice(from - left, to === undefined ? undefined : to - left);
      const first = blocks.find((block) => block.kind === "reasoning" || block.kind === "text");
      return { size: sizeOf(blocks), begins: first?.text.trim().slice(0, 200) ?? "" };
    };
    const could = regionsThatCouldLeave(thinking);
    const learnedBy = new Map(
      rows<{ region: number; id: number }>(
        id,
        "SELECT json_extract(details, '$.region') AS region, id FROM doing WHERE what = 'learning a region' ORDER BY id",
      ).map((one) => [one.region, one.id]),
    );
    return {
      call:
        rows<{ id: number }>(id, "SELECT id FROM calls WHERE part = 'thinker' ORDER BY id DESC LIMIT 1")[0]?.id ?? null,
      regions: regions.map(({ number, from, to }) => {
        const queued = queue.regions.find((one) => one.region === number);
        return {
          region: number,
          state: queued === undefined ? "learned" : queued.waits === null ? "being learned" : "waiting",
          waits: queued?.waits ?? null,
          kept: !could.some((one) => one.number === number),
          run: learnedBy.get(number) ?? null,
          ...within(from, to),
        };
      }),
      open: within(regions.at(-1)?.to ?? left),
      could: sizeOf(context.blocks.slice(0, Math.max(0, (could.at(-1)?.to ?? left) - left))),
      needed: CHAIN_CHARS,
      since: workSinceView(thinking, saved.thinker.room),
      every: VIEW_EVERY,
    };
  }

  /** which one a thing is, where it says */
  const NOW = `id, within, who, what, began, ended, how, coalesce(json_extract(details, '$.tool'),
    'region ' || json_extract(details, '$.region'), 'area ' || json_extract(details, '$.area'),
    json_extract(details, '$.source'), '') AS of`;
  const named = (row: Now): Now => (row.what === "a first look" ? { ...row, of: nameOf(namedBy(row.of)) } : row);

  return {
    divided: dividedOf,

    now(id: string): Status {
      return {
        going: rows<Now>(id, `SELECT ${NOW} FROM doing WHERE ended IS NULL AND within IS NOT NULL ORDER BY id`).map(
          named,
        ),
        last: rows<Now>(
          id,
          `SELECT ${NOW} FROM doing WHERE id IN (SELECT max(id) FROM doing WHERE ended IS NOT NULL AND what <> 'at rest'
             AND what NOT LIKE 'waiting%' AND who <> 'run' GROUP BY who, what = 'a first look') ORDER BY ended DESC`,
        ).map(named),
        context: ["thinker", "speaker"].flatMap((part) =>
          rows<{ part: string; tokens: number }>(
            id,
            `SELECT part, coalesce(tokens_in, 0) + coalesce(cache_read, 0)
               + iif(model LIKE 'claude-%', coalesce(cache_write, 0), 0) AS tokens
             FROM calls WHERE part = ? AND how = 'answered' ORDER BY id DESC LIMIT 1`,
            part,
          ),
        ),
        calls: rows<Status["calls"][number]>(
          id,
          "SELECT id, part, model, began FROM calls WHERE ended IS NULL ORDER BY id",
        ),
        troubles: rows<Status["troubles"][number]>(
          id,
          `SELECT * FROM (
             SELECT ended AS at, part, how || ': ' || coalesce(error, 'it did not say why') AS what, id AS call
               FROM calls WHERE how IN ('failed', 'refused') AND ended > (SELECT max(began) FROM calls) - ?1
             UNION ALL
             SELECT at, who, 'tried again: ' || json_extract(details, '$.why'), NULL
               FROM happened WHERE what = 'a call is tried again' AND at > (SELECT max(began) FROM calls) - ?1
           ) ORDER BY at DESC LIMIT ${TROUBLES}`,
          LATELY,
        ),
        queue: queueOf(id),
      };
    },

    /** every time a region was learned, the newest first */
    learnRuns(id: string): LearnRun[] {
      const what = "learning a region";
      const usd = spentOn(id, what);
      const steps = Map.groupBy(
        rows<LearnRun["steps"][number] & { within: number }>(
          id,
          `SELECT id, within, what, began, ended FROM doing
           WHERE within IN (SELECT id FROM doing WHERE what = ?) ORDER BY id`,
          what,
        ),
        (one) => one.within,
      );
      const wrote = new Map(
        rows<{ within: number; entries: number; links: number; memories: number }>(
          id,
          `SELECT within, json_array_length(details, '$.entries') AS entries, json_array_length(details, '$.links') AS links,
             json_array_length(details, '$.memories') AS memories FROM happened WHERE what = 'a region was written'`,
        ).map(({ within, ...one }) => [within, one]),
      );
      const fronts = new Map(
        rows<{ region: number; id: number }>(
          id,
          `SELECT json_extract(details, '$.region') AS region, id FROM doing
           WHERE what = 'summarising a region for the front' AND how = 'done'`,
        ).map((one) => [one.region, one.id]),
      );
      return rows<Omit<LearnRun, "steps" | "usd" | "wrote" | "front">>(
        id,
        `SELECT id, began, ended, how, error, json_extract(details, '$.region') AS region
         FROM doing WHERE what = ? ORDER BY id DESC`,
        what,
      ).map((run) => ({
        ...run,
        usd: usd.get(run.id) ?? 0,
        steps: steps.get(run.id) ?? [],
        wrote: wrote.get(run.id) ?? null,
        front: fronts.get(run.region) ?? null,
      }));
    },

    /** every first look, the newest first */
    firstLooks(id: string): FirstLookRow[] {
      const what = "a first look";
      const usd = spentOn(id, what);
      return rows<Omit<FirstLookRow, "usd" | "kind" | "name" | "known"> & { source: string; known: number }>(
        id,
        `SELECT id, began, ended, how, error, json_extract(details, '$.source') AS source,
           coalesce(json_extract(details, '$.look.kept.description.whatItIs'), '') AS whatItIs,
           coalesce(json_array_length(details, '$.look.kept.lines'), 0) AS notes,
           json_type(details, '$.look') IS NOT NULL AND coalesce(json_type(details, '$.look.kept'), 'null') = 'null' AS known
         FROM doing WHERE what = ? ORDER BY id DESC`,
        what,
      ).map(({ source, known, ...row }) => ({
        ...row,
        ...namedBy(source),
        known: known === 1,
        usd: usd.get(row.id) ?? 0,
      }));
    },

    /** every look of the dreamer's, the newest first */
    dreamLooks(id: string): DreamLook[] {
      const usd = new Map([...spentOn(id, "a look"), ...spentOn(id, FOLLOW_UP)]);
      const landed = Map.groupBy(
        rows<{ root: number; calls: string; notDone: number }>(
          id,
          `${WITHIN} SELECT it.root, json_extract(h.details, '$.calls') AS calls,
             json_array_length(h.details, '$.notLanded') AS notDone
           FROM happened h JOIN it ON h.within = it.id WHERE h.what = 'what it did landed'`,
          "looking over an area",
        ),
        (one) => one.root,
      );
      const areas = Map.groupBy(
        rows<Omit<DreamArea, "did" | "notDone"> & { within: number }>(
          id,
          `SELECT id, within, began, ended, how, error, json_extract(details, '$.area') AS area,
             json_extract(details, '$.memories') AS memories, json_extract(details, '$.tokens') AS tokens
           FROM doing WHERE what = 'looking over an area' ORDER BY id`,
        ),
        (one) => one.within,
      );
      const regions = new Map(
        rows<{ within: number; regions: number }>(
          id,
          "SELECT within, json_extract(details, '$.regions') AS regions FROM happened WHERE what = 'a look begins'",
        ).map((one) => [one.within, one.regions]),
      );
      return rows<Omit<DreamLook, "usd" | "followUp" | "regions" | "areas"> & { what: string }>(
        id,
        "SELECT id, what, began, ended, how, error FROM doing WHERE what IN ('a look', ?) AND who = 'dreamer' ORDER BY id DESC",
        FOLLOW_UP,
      ).map(({ what, ...look }) => ({
        ...look,
        followUp: what === FOLLOW_UP,
        usd: usd.get(look.id) ?? 0,
        regions: regions.get(look.id) ?? null,
        areas: (areas.get(look.id) ?? []).map(({ within: _, ...area }) => {
          const came = landed.get(area.id) ?? [];
          // (each call is kept as its tool's name, then what it was given)
          const calls = came.flatMap((one) => JSON.parse(one.calls) as string[]); // cast: as the dreamer logs them
          const did = calls.map((call) => call.split(" ")[0] ?? "");
          return {
            ...area,
            did: Object.fromEntries([...Map.groupBy(did, (one) => one)].map(([name, all]) => [name, all.length])),
            notDone: came.reduce((sum, one) => sum + one.notDone, 0),
          };
        }),
      }));
    },
  };
}

/** What a thing met is, from what the harness knows it by (`message 7`, or its kind and its attributes as JSON). */
function namedBy(key: string): { kind: string; name: string } {
  const [, kind = "", rest = ""] = /^(\S+) (.*)$/s.exec(key) ?? [];
  if (kind === "message") {
    return { kind, name: `C${rest}` };
  }
  try {
    const attrs = Object.fromEntries(JSON.parse(rest) as [string, string][]); // cast: as `src/work/work.ts` writes a source's key
    if (attrs.path !== undefined) {
      return { kind, name: attrs.path };
    }
    const given = Object.values(JSON.parse(attrs.arguments ?? "{}") as Record<string, unknown>); // cast: a call's arguments
    const first = given.find((one) => typeof one === "string" && one !== "");
    return { kind: attrs.tool ?? kind, name: String(first ?? "").split("\n")[0] ?? "" };
  } catch {
    return { kind, name: rest };
  }
}
const nameOf = ({ kind, name }: { kind: string; name: string }): string => `${kind} ${name}`;
