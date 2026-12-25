/**
 * A `recall` answered, as data. By words (`what`): what a view asked with the words would bring, the words weighing
 * most. By the id of anything in view (`id`):
 *
 *   a memory    it whole, the regions beside it, and the layer one step out from it
 *   an entry    each memory that holds it, whole as they fit (none: it was forgotten in each), and the layer one step out from the entry
 *   a source    (a message too) its own memory, as a memory
 *
 * A source has no memory until the region that met it is learned, so there is nowhere yet to walk from, and it is
 * recalled by words: what its first look noted (waited for where it is under way), else its own. An entry always has
 * somewhere: one forgotten in every memory that held it keeps its other links.
 */

import { join } from "node:path";
import { readLinesOf } from "../learning/first-look-rows.ts";
import { wording } from "../lib/wording.ts";
import type { Context, Memory, MemoryChunk, Source, Stretch } from "../shared/context/types.ts";
import { reservedId } from "../shared/context/util.ts";
import type { FirstLook } from "../shared/work-steps.ts";
import { goneFromStore, memoryOfSource } from "../store/rules.ts";
import type { Store } from "../store/store.ts";
import type { InView } from "./candidates.ts";
import { nearestFirst, recallLayer } from "./layer.ts";
import { broughtTo, gistsFitted, givenAt, lookOf, oneWholeOf, wholesFitted } from "./looks.ts";
import { RANK_DEFAULTS, towardsWords } from "./rank.ts";
import { Reads, regionNeighbours } from "./reads.ts";
import type { Asked } from "./roots.ts";
import { choose, grouped, type Reading, reading, type Shown } from "./view.ts";

/** The share of the room the memories holding an entry may take whole, in hundredths; the layer has the rest. */
const HOLDERS_SHARE = 75;

type Counting = Readonly<{ count: (text: string) => number }>;

/** A recall's answer: any words of its own, and the memories it brings back (null: none). */
export type Recalled = Readonly<{ text: string; memories: MemoryChunk[] | null }>;

/** What an id names: by its id in the store, or a source with the name the store keeps its memory under (null: none). */
export type Named =
  | Readonly<{ is: "memory" | "entry"; id: string }>
  | Readonly<{ is: "source"; source: Source; keptAs: string | null }>;

/** Where a recall by id came to: its answer; or nothing to walk from, with what is to be said of that (`line`), and
 * the words to recall by instead (`words`; empty: none). */
export type ByIdCame = Readonly<{ answer: Recalled }> | Readonly<{ line: string; words: string }>;

export const say = (name: string, fields: Readonly<Record<string, string>> = {}): string =>
  wording(join(import.meta.dir, "prompts"), name, fields);

/** The memory or entry shown by an id ("M3", "E4"), or the source in the context ("S5"); null: none is. */
export function shownBy(id: string, { ids, sources, blocks }: Context): Named | Source | null {
  const letter = id.slice(0, 1);
  const by = (held: ReadonlyMap<string, number>): string | null =>
    [...held].find(([, number]) => `${letter}${number}` === id)?.[0] ?? null;
  if (letter === "M" || letter === "E") {
    const found = by(letter === "M" ? ids.memories : ids.entries);
    return found === null ? null : { is: letter === "M" ? "memory" : "entry", id: found };
  }
  const held = [...sources, ...blocks.flatMap((block) => (block.kind === "result" ? [block] : []))];
  // (the last, where one was brought again: as the thinker has it now)
  return held.findLast((one) => one.is !== null && one.is !== "message" && `S${one.id}` === id) ?? null;
}

/** What a first look noted, as words to recall by: what the source is, what it is good for, and each line. */
export function notedIn(look: FirstLook | null): string {
  const { whatItIs = "", goodFor = "" } = look?.kept?.description ?? {};
  const lines = look === null ? [] : readLinesOf(look).map((line) => line.text);
  return [whatItIs, goodFor, ...lines].filter((one) => one.trim() !== "").join("\n");
}

/** A recall by words: what a view asked with the words would bring, ranked with the words weighing most; said after
 * `line` where there is one. */
export function recallByWords(db: Store, asked: Asked, inView: InView, room: number, o: Counting, line = ""): Recalled {
  const chosen = choose(db, asked, inView, { ...o, settings: towardsWords(RANK_DEFAULTS) });
  const { wholes, gists, inViewAlready } = broughtTo(chosen, inView, room, true);
  const { memories } = lookOf(chosen, wholes, gists, inViewAlready);
  const none = say("recall_found-nothing");
  return memories === null ? { text: line === "" ? none : `${line}\n\n${none}`, memories } : { text: line, memories };
}

/** A recall by id. `shownAs`: the id as it was given; `ids`: those the thinker's context holds. */
export function recallById(
  db: Store,
  named: Named,
  shownAs: string,
  asked: Asked,
  inView: InView,
  ids: Context["ids"],
  room: number,
  o: Counting,
): ByIdCame {
  const nothing = { line: say("recall_asked-nothing"), words: "" };
  if (named.is === "entry") {
    const memories = aroundEntry(db, named.id, asked, inView, room, o);
    return memories === null ? nothing : { answer: { text: "", memories } };
  }
  if (named.is === "source") {
    // (one since merged into another is part of that one; one deleted, or that holds nothing, is as if never kept)
    const memory = named.keptAs === null ? null : memoryOfSource(db, named.keptAs);
    const memories = memory === null ? null : aroundMemory(db, memory, asked, inView, room, o);
    return memories === null ? { line: "", words: named.source.text } : { answer: { text: "", memories } };
  }
  const gone = goneFromStore(db, named.id);
  if (gone === "deleted") {
    return { line: say("recall_deleted", { memory: shownAs }), words: "" };
  }
  // that memory, or the one it was merged into since
  const memories = aroundMemory(db, gone === null ? named.id : gone.mergedInto, asked, inView, room, o);
  if (gone === null) {
    return memories === null ? nothing : { answer: { text: "", memories } };
  }
  return memories === null
    ? { line: say("recall_merged", { memory: shownAs }), words: "" }
    : {
        answer: {
          text: say("recall_merged-into", { memory: shownAs, into: `M${reservedId(ids.memories, gone.mergedInto)}` }),
          memories,
        },
      };
}

/**
 * The memory whole, the region just before and just after it where it is a region's, then the layer one step out from
 * it at gists, as many as fit the room; those in view already after the rest. The memory says how many more are
 * nearby than came (`more_nearby`). Null: the store holds nothing of it to show.
 */
function aroundMemory(db: Store, memory: string, asked: Asked, inView: InView, room: number, o: Counting) {
  const store = reading(db, o.count);
  if (store.of(memory) === null || store.holdsNothing(memory)) {
    return null;
  }
  const own = new Set(inView.ownRegions);
  const near = regionNeighbours(db, memory, own);
  const beside = [near.before, near.after].filter((id) => id !== null);
  const layer = layerFrom(db, `memory ${memory}`, beside, asked, inView, store, (ranked) =>
    gistsFitted(ranked, room, store),
  );
  const order = [
    ...(near.before === null ? [] : [near.before]),
    memory,
    ...(near.after === null ? [] : [near.after]),
    ...layer.ids,
  ];
  const shown: Shown[] = [...new Set(order)]
    .filter((id) => store.of(id) !== null)
    .map((id) => ({ id, level: id === memory ? "whole" : "gist" }));
  return withMoreNearby(grouped(db, shown, store), memory, layer.more);
}

/**
 * The memories that hold an entry, the nearest to what is asked first: whole as many as fit their share of the room
 * (at least one), the rest at gists; then the layer one step out from the entry. None of a region whose thinking is
 * still in the context. Null: no memory holds it, and it is tied to nothing one holds.
 */
function aroundEntry(db: Store, entry: string, asked: Asked, inView: InView, room: number, o: Counting) {
  const store = reading(db, o.count);
  const reads = new Reads(db);
  const holding = reads
    .holdersOf(entry)
    .map((one) => one.id)
    .filter((id) => !inView.ownRegions.includes(id) && store.of(id) !== null && !store.holdsNothing(id));
  const holders = nearestFirst(db, reads, holding, asked);
  const share = Math.floor((room * HOLDERS_SHARE) / 100);
  const wholes = wholesFitted(holders, share, store);
  const layer = layerFrom(db, `line ${entry}`, holders, asked, inView, store, (ranked) =>
    gistsFitted(ranked, Math.max(0, room - wholes.used), store),
  );
  // (held by none, one of those a step out is whole)
  const notWhole = layer.ids.filter((id) => !givenAt(inView, id, "whole"));
  const whole = new Set(holders.length > 0 ? wholes.ids : oneWholeOf(notWhole, share, store).ids);
  const order = [...wholes.ids, ...holders.filter((id) => !wholes.ids.includes(id) && store.hasGist(id)), ...layer.ids];
  const shown: Shown[] = order
    .filter((id) => store.of(id) !== null)
    .map((id) => ({ id, level: whole.has(id) ? "whole" : "gist" }));
  const first = holders[0];
  if (shown.length === 0) {
    return null;
  }
  const chunks = grouped(db, shown, store);
  return first === undefined ? chunks : withMoreNearby(chunks, first, layer.more);
}

/** The layer one step out from `start`, as many as `fit`, those in view already last; and how many more there are. */
function layerFrom(
  db: Store,
  start: string,
  leaveOut: readonly string[],
  asked: Asked,
  inView: InView,
  store: Reading,
  fit: (ranked: readonly string[]) => string[],
): { ids: string[]; more: number } {
  const own = new Set(inView.ownRegions);
  const isGiven = (id: string): boolean => givenAt(inView, id, "gist");
  const layer = recallLayer(db, start, asked, {
    leaveOut: new Set([...own, ...leaveOut]),
    inView: new Set([...inView.given.keys(), ...own]),
    pointAt: isGiven,
    hasGist: store.hasGist,
    fit,
  });
  const ids = [...layer.ids.filter((id) => !isGiven(id)), ...layer.ids.filter(isGiven), ...layer.pointers];
  return { ids: [...new Set(ids)], more: layer.more };
}

/** The chunks with the memory named saying how many more are nearby. */
function withMoreNearby(chunks: MemoryChunk[], memory: string, more: number): MemoryChunk[] {
  const said = <M extends Memory>(one: M): M =>
    one.databaseId === memory ? { ...one, attrs: { ...one.attrs, more_nearby: String(more) } } : one;
  const saidIn = <C extends Memory | Stretch>(one: C) => (Array.isArray(one) ? one.map(said) : said(one));
  return chunks.map((chunk) =>
    !Array.isArray(chunk) && "cluster" in chunk ? { cluster: chunk.cluster.map(saidIn) } : saidIn(chunk),
  );
}
