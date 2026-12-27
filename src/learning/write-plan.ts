/**
 * A region's plan written: its memories, its entries, its links, in that order; then the count on each
 * entry the work said again, and each memory's summary. One transaction, and no decision: every one was made by
 * `resolve`.
 */

import { machineNow, secondsOf } from "../lib/dates.ts";
import { sortedJson } from "../lib/json.ts";
import { link } from "../store/links.ts";
import { GENERAL } from "../store/rules.ts";
import { beginStep } from "../store/steps.ts";
import type { Store } from "../store/store.ts";
import { keepSummary } from "./kept-summary.ts";
import type { End, NewSummary, Plan } from "./plan.ts";
import { type PieceRead, type ReadingsMade, writeReadings } from "./readings.ts";
import { writeSmells } from "./smells.ts";
import type { Spot } from "./spots.ts";

/**
 * `as`: the region written for good, with the state reader's reads of its pieces, where in them the words its first looks copied stand, the run it is of, and the summaries that could not be made; or "as filed", the region
 * only laid over the store, for the next one or a summary to be shown, which makes no step, events or smells.
 * -> what came of the smells, in numbers, for the run's log (null: none were made).
 */
export type WrittenAs = Readonly<{
  reads: readonly PieceRead[];
  spots: readonly Spot[];
  runId: string;
  notMade?: readonly Readonly<{ memory: string; why: string }>[];
}>;

type Smelled = Readonly<{ things: number }> & ReadingsMade;

export function writePlan(
  store: Store,
  plan: Plan,
  summaries: readonly NewSummary[],
  as: WrittenAs | "as filed" = "as filed",
): Smelled | null {
  const now = machineNow();
  const region = plan.smells.region;
  let smelled: Smelled | null = null;
  // something that happened, for the store's log: of a memory, an entry or a link
  const event = (kind: string, actor: string, of: { memory?: string; entry?: string; link?: string }): void => {
    store
      .query(
        `INSERT INTO events (at, kind, memory_id, entry_id, link_id, region, weight, confidence, actor, note)
          VALUES (?, ?, ?, ?, ?, ?, 1.0, NULL, ?, '{}')`,
      )
      .run(now, kind, of.memory ?? null, of.entry ?? null, of.link ?? null, region, actor);
  };
  store.transaction(() => {
    // the step, first: the store's history, which the console's graph and its rewinding read
    if (as !== "as filed") {
      const times = plan.memories.find((one) => one.id === region)?.experience;
      const at = times === undefined || times === null ? now : secondsOf(times.ended ?? times.started);
      beginStep(store, { kind: "region", who: "", region, runId: as.runId, at });
    }

    for (const memory of plan.memories) {
      store
        .query(
          `INSERT INTO memories (
             id, visible, experience, created_at, created_by, attributes, met_as,
             region_number, started_at, finished_at, summary_holds
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          memory.id,
          memory.visible ? 1 : 0,
          memory.experience === null ? 0 : 1,
          now,
          memory.createdBy,
          sortedJson(memory.attributes),
          memory.sourceKey,
          memory.experience?.number ?? null,
          memory.experience === null ? null : secondsOf(memory.experience.started),
          memory.experience?.ended == null ? null : secondsOf(memory.experience.ended),
          memory.summary ?? "",
        );
    }

    for (const entry of plan.entries) {
      store
        .query("INSERT INTO entries (id, words, learned_at, created_by, attributes) VALUES (?, ?, ?, ?, ?)")
        .run(
          entry.id,
          entry.words,
          secondsOf(entry.learnedAt),
          entry.createdBy,
          sortedJson({ ...entry.attributes, ...(entry.fromGeneralKnowledge ? { [GENERAL]: true } : {}) }),
        );
    }

    for (const entry of plan.entries) {
      for (const { name, kind } of entry.about) {
        store
          .query(
            `INSERT INTO mentions (entry_id, role, kind, name, region, at, created_by)
              VALUES (?, 'about', ?, ?, ?, ?, ?)`,
          )
          .run(entry.id, kind, name, region, now, entry.createdBy);
      }
    }

    for (const one of plan.links) {
      const made = link(store, {
        kind: one.kind,
        from: ended(one.from),
        to: ended(one.to),
        created_by: one.createdBy,
        id: () => crypto.randomUUID(),
        created_at: () => now,
        ...(one.original === undefined ? {} : { original: one.original }),
        ...(one.attributes === undefined ? {} : { attributes: one.attributes }),
      });
      if (as !== "as filed" && made.made && one.createdBy === "link") {
        event("linked", "link", { link: made.id });
      }
    }
    if (as !== "as filed") {
      for (const entry of plan.entries) {
        event("learned", entry.createdBy, { entry: entry.id });
      }
    }

    for (const entry of plan.repeats) {
      store
        .query(
          `UPDATE entries
           SET attributes = json_set(attributes, '$.repeated', COALESCE(json_extract(attributes, '$.repeated'), 0) + 1)
           WHERE id = ?`,
        )
        .run(entry);
    }

    for (const one of summaries) {
      keepSummary(store, one);
    }
    // (a region laid over the store as filed is written without its smells: nothing drawn for the next region reads
    // them)
    if (as !== "as filed") {
      for (const one of summaries) {
        event("summarised", "learner", { memory: one.memory });
      }
      for (const one of as.notMade ?? []) {
        store
          .query(
            `INSERT INTO flags (memory_id, entry_id, met_as, kind, text, suggest, region, created_at, created_by)
              VALUES (?, NULL, NULL, 'summary not made', ?, '', ?, ?, 'memory-summary')`,
          )
          .run(one.memory, one.why, region, now);
      }
      const { sniff, things } = writeSmells(store, plan, now);
      smelled = { things, ...writeReadings(store, sniff, as.reads, plan.smells.learned, as.spots, now) };
    }
  })();
  return smelled;
}

const ended = (end: End): readonly ["entry" | "memory", string] =>
  "entry" in end ? ["entry", end.entry] : ["memory", end.memory];
