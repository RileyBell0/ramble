/**
 * The summaries owed once memories change: by a region's learning, of each memory its plan changes, before the plan is
 * written, so a memory's new summary is written with it; and by the dreamer's look, of those it changed.
 *
 *   shown     the memory whole in `<to_summarise>`, and in `<tied_elsewhere>` the entries of other memories its ties
 *             point to
 *   stands    a memory whose summary was made from exactly what it would be shown now is not read again
 *   read      the four parts, in one call (`read-summary.ts`)
 *   vectors   the summary's two parts and the memory's whole text
 *
 * A summary that could not be made leaves the standing one as it was, and is said (`notMade`).
 */

import { countTokens } from "../lib/tokens.ts";
import { embedWholeOrInPieces } from "../lib/vectors.ts";
import { xmlOf } from "../lib/xml.ts";
import { logFor } from "../log/log.ts";
import { prepareAlone } from "../shared/context/prepare.ts";
import { prepareEntry } from "../shared/context/prepare-entry.ts";
import { renderEntry, renderMemories } from "../shared/context/render.ts";
import type { Config, Context, Entry, Seen, StoredMemory } from "../shared/context/types.ts";
import type { Asking } from "../shared/look.ts";
import { CITES, HOLDS } from "../store/links.ts";
import { readMemory } from "../store/read-memory.ts";
import { rolledBack, type Store } from "../store/store.ts";
import { keepSummary, madeFrom, summaryStands } from "./kept-summary.ts";
import type { NewSummary, Plan } from "./plan.ts";
import { readSummary } from "./read-summary.ts";
import { writePlan } from "./write-plan.ts";

const log = logFor("summaries");

/** What makes a memory's vectors: a list of texts at once, or one long text whole (null where it is over the
 * window). */
export type Embedder = Readonly<{
  model: string;
  embed: (texts: readonly string[], stop: AbortSignal) => Promise<number[][]>;
  embedWhole: (text: string, stop: AbortSignal) => Promise<{ vector: number[]; tokens: number } | null>;
}>;

/** How a memory is drawn for the step that summarises it. */
const DRAWN_AS: Config = { idName: "id", apart: true, everyLearnedAt: false, callHandles: true };

/** The summaries made, and the memories one could not be made for, with why. */
type Made = Readonly<{ summaries: NewSummary[]; notMade: { memory: string; why: string }[] }>;

/** What the summary step is shown of a memory. `whole`: the memory's own part of it, which its `whole` vector is made
 * over; `entries`: how many it holds. */
type Shown = Readonly<{ memory: string; message: string; whole: string; entries: number }>;

/** A summary for each memory the plan changes, made from the memory as the plan leaves it: read from the store with the
 * plan laid over it. `had`: those made for the plan before it was made again; one whose memory still reads the same is
 * used, not asked for again. */
export async function summarise(
  plan: Plan,
  store: Store,
  model: Asking,
  embedder: Embedder | null,
  stop: AbortSignal,
  had: readonly NewSummary[] = [],
): Promise<Made> {
  const { changed, due } = rolledBack(store, () => {
    writePlan(store, plan, [], "as filed");
    const all = changedBy(plan, store).flatMap((id) => toSummarise(store, id) ?? []);
    return { changed: all, due: all.filter((one) => !summaryStands(store, one, embedder?.model ?? null)) };
  });
  const still = had.filter((one) => due.some((now) => now.memory === one.memory && madeFrom(now.message) === one.from));
  const asks = due.filter((one) => !still.some((made) => made.memory === one.memory));
  // (how big each message is: it holds its memory whole, and so grows with a memory touched region after region)
  log.happened("memories were looked at for new summaries", {
    region: plan.smells.region,
    memories: changed.map((one) => ({
      memory: one.memory,
      entries: one.entries,
      chars: one.message.length,
      tokens: countTokens(one.message),
      read: asks.includes(one),
    })),
  });
  const { summaries, notMade } = await readAll(asks, model, embedder, stop);
  return { summaries: [...still, ...summaries], notMade };
}

/**
 * The summaries of these memories as the store holds them, for the dreamer's look: those that do not stand, made. ->
 * what keeps them, in a write already open: only of a memory that still reads as what its summary was made from, since
 * learning may have written it meanwhile, with a summary of its own.
 */
export async function summariseMemories(
  store: Store,
  model: Asking,
  embedder: Embedder | null,
  memories: readonly string[],
  stop: AbortSignal,
): Promise<(at: number) => void> {
  const asks = memories
    .flatMap((id) => toSummarise(store, id) ?? [])
    .filter((one) => !summaryStands(store, one, embedder?.model ?? null));
  const { summaries } = await readAll(asks, model, embedder, stop);
  return (at) => {
    for (const one of summaries) {
      const now = toSummarise(store, one.memory);
      if (now !== null && madeFrom(now.message) === one.from) {
        keepSummary(store, one);
        store
          .query(
            `INSERT INTO events (at, kind, memory_id, entry_id, link_id, region, weight, confidence, actor, note)
              VALUES (?, 'summarised', ?, NULL, NULL, NULL, 1.0, NULL, 'dreamer', '{}')`,
          )
          .run(at, one.memory);
      }
    }
  };
}

/** Each memory asked about read, and its vectors made. */
async function readAll(
  asks: readonly Shown[],
  model: Asking,
  embedder: Embedder | null,
  stop: AbortSignal,
): Promise<Made> {
  const reads = await Promise.all(
    asks.map(async (one) => ({ ...one, read: await readSummary(model, one.message, stop) })),
  );
  const idle = reads.filter(({ read }) => "failed" in read && !read.called).map((one) => one.memory);
  if (idle.length > 0) {
    throw new Error(`a memory summary did not do its work: its looks made no call (memory ${idle.join(", ")})`);
  }
  const made = reads.flatMap((one) => ("failed" in one.read ? [] : [{ ...one, read: one.read }]));
  // the vectors: each summary's two parts at once, and each memory's whole text
  const parts =
    embedder === null || made.length === 0
      ? []
      : await embedder.embed(
          made.flatMap(({ read }) => [read.holds, read.helps]),
          stop,
        );
  if (embedder !== null && parts.length !== made.length * 2) {
    throw new Error(
      `a memory summary's vectors: the embedder gave back ${parts.length} vectors for ${made.length * 2} texts`,
    );
  }
  const summaries: NewSummary[] = [];
  for (const [i, { memory, message, whole, read }] of made.entries()) {
    const vector = embedder === null ? null : (await embedWholeOrInPieces(embedder, whole, stop)).vector;
    summaries.push({
      memory,
      summary: read.holds,
      mayHelpWith: read.helps,
      gist: read.gist,
      line: read.line,
      from: madeFrom(message),
      vectors:
        embedder === null || vector === null
          ? null
          : {
              model: embedder.model,
              summary: parts[i * 2] ?? [],
              mayHelpWith: parts[i * 2 + 1] ?? [],
              whole: Array.from(vector),
            },
    });
  }
  return {
    summaries,
    notMade: reads.flatMap((one) => ("failed" in one.read ? [{ memory: one.memory, why: one.read.failed }] : [])),
  };
}

/** The memories a plan changes: those its entries join; those holding an entry Link tied one of them to; and those Link
 * tied one to as a whole. The plan's rows are in the store. */
function changedBy(plan: Plan, store: Store): string[] {
  const planned = new Set(plan.entries.map((one) => one.id));
  const joined = plan.links.flatMap((one) =>
    one.kind === HOLDS && "memory" in one.from && "entry" in one.to && planned.has(one.to.entry)
      ? [one.from.memory]
      : [],
  );
  const holding = store.query<{ id: string }, [string, string]>(
    "SELECT from_id AS id FROM links WHERE kind = ? AND to_id = ? AND forgetting IS NULL",
  );
  const tied = plan.links
    .filter((one) => one.createdBy === "link" && one.kind !== HOLDS && one.kind !== CITES)
    .flatMap((one) => [one.from, one.to])
    .flatMap((end) => {
      if ("memory" in end) {
        return [end.memory];
      }
      return planned.has(end.entry) ? [] : holding.all(HOLDS, end.entry).map((row) => row.id);
    });
  const shown = store.query("SELECT 1 FROM memories WHERE id = ? AND visible = 1");
  return [...new Set([...joined, ...tied])].filter((id) => shown.get(id) !== null);
}

/**
 * What the summary step is shown of a memory: the memory whole in `<to_summarise>`, and in `<tied_elsewhere>` the
 * entries of other memories that its ties point to. Null: there is no such memory, or it holds nothing to summarise.
 */
function toSummarise(store: Store, id: string): Shown | null {
  const memory = readMemory(store, id)?.memory;
  const entries = memory === undefined ? [] : entriesOf(memory);
  if (memory === undefined || entries.length === 0) {
    return null;
  }
  const ids: Context["ids"] = { memories: new Map(), entries: new Map(), sources: new Set() };
  const own = xmlOf(renderMemories(prepareAlone([{ ...memory, level: "whole" }], ids), DRAWN_AS));

  const held = new Set(entries.map((entry) => entry.databaseId));
  const pointedAt = [...entries, memory]
    .flatMap((thing) => Object.values(thing.ties).flatMap((ends) => ends ?? []))
    .flatMap((end) => ("entry" in end && !held.has(end.entry) ? [end.entry] : []));
  const seen: Seen = { memories: new Map(), entries: new Map(), ids };
  const elsewhere = [...new Set(pointedAt)].flatMap((entry) => {
    const found = entryIn(store, entry);
    return found === null ? [] : [xmlOf(renderEntry(prepareEntry(found.entry, found.memory, seen), DRAWN_AS))];
  });
  const tied = elsewhere.length === 0 ? [] : ["<tied_elsewhere>", ...elsewhere, "</tied_elsewhere>"];
  const whole = ["<to_summarise>", own, "</to_summarise>"];
  return {
    memory: id,
    entries: entries.length,
    message: ["<provided>", ...whole, ...tied, "</provided>"].join("\n"),
    whole: whole.join("\n"),
  };
}

/** Every entry of a memory, in the order it is drawn. */
const entriesOf = (memory: StoredMemory): Entry[] => [
  ...(memory.firstLook?.entries ?? []),
  ...memory.entries,
  ...memory.addedLater,
];

/** An entry, and the first memory it was put in. Null: no memory holds it. */
function entryIn(store: Store, id: string): { entry: Entry; memory: string } | null {
  const holder = store
    .query<{ id: string }, [string, string]>(
      "SELECT from_id AS id FROM links WHERE kind = ? AND to_id = ? AND forgetting IS NULL ORDER BY rowid LIMIT 1",
    )
    .get(HOLDS, id);
  const read = holder === null ? null : readMemory(store, holder.id);
  const entry = read === null ? undefined : entriesOf(read.memory).find((one) => one.databaseId === id);
  return entry === undefined || holder === null ? null : { entry, memory: holder.id };
}
