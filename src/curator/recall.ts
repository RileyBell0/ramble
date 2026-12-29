/**
 * A `recall` answered, as data. By words (`what`): what a view asked with the words would bring, the words weighing
 * most; its memories are taken from the crowd as a view's are, once the crowd has been given the words. By the id of
 * anything in view (`id`): a small curation of its own, whose one root is the thing recalled; nothing is taken from
 * the crowd for it, and its words, where it has any, are put into the crowd by the curator once it is answered. What
 * was asked for is always in it, whole whatever its size, and what the walk found is ranked into the room that is left:
 *
 *   a memory    itself
 *   an entry    the best placed of the memories that hold it (none: it was forgotten in each, and what was found stands alone)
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
import { broughtTo, lookOf } from "./looks.ts";
import { RANK_DEFAULTS, rankOrder, towardsWords } from "./rank.ts";
import type { Thing } from "./reads.ts";
import type { Asked } from "./roots.ts";
import { rankedAndFitted } from "./view.ts";

/** How a recall's memories are sized, and for one by words where the crowd feeds it, the crowd's places, the most
 * stood on first (null or left out: there is no crowd, and it is found by its roots and the walk from them). */
type Counting = Readonly<{ count: (text: string) => number; crowd?: readonly string[] | null }>;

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
  const ranked = rankedAndFitted(db, asked, inView, { ...o, settings: towardsWords(RANK_DEFAULTS) });
  const { memories } = lookOf(ranked, inView, broughtTo(ranked, inView, room, true));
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
  const around = (thing: Thing) => aroundThing(db, thing, asked, inView, room, o);
  const nothing = { line: say("recall_asked-nothing"), words: "" };
  if (named.is === "entry") {
    const memories = around({ is: "entry", id: named.id });
    return memories === null ? nothing : { answer: { text: "", memories } };
  }
  if (named.is === "source") {
    // (one since merged into another is part of that one; one deleted, or that holds nothing, is as if never kept)
    const memory = named.keptAs === null ? null : memoryOfSource(db, named.keptAs);
    const memories = memory === null ? null : around({ is: "memory", id: memory });
    return memories === null ? { line: "", words: named.source.text } : { answer: { text: "", memories } };
  }
  const gone = goneFromStore(db, named.id);
  if (gone === "deleted") {
    return { line: say("recall_deleted", { memory: shownAs }), words: "" };
  }
  // that memory, or the one it was merged into since
  const memories = around({ is: "memory", id: gone === null ? named.id : gone.mergedInto });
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
 * A small curation around one thing: what was asked for, and what the walk from it found, in the room there is, with the
 * experiences either side of any that comes whole. The
 * memory asked for says how many more were found than came (`more_nearby`). Null: the store holds nothing of it to show.
 */
function aroundThing(db: Store, thing: Thing, asked: Asked, inView: InView, room: number, o: Counting) {
  const ask: Asked = { ...asked, starts: [thing], startsAlone: true };
  const chosen = rankedAndFitted(db, ask, inView, { ...o, settings: towardsWords(RANK_DEFAULTS) });
  const { ranked, memories } = chosen.found;
  // (one that holds an entry and the walk did not come to is placed after those it did)
  const holding = new Set(thing.is === "memory" ? [thing.id] : chosen.reads.holdersOf(thing.id).map((one) => one.id));
  const askedFor =
    [...ranked, ...rankOrder([...memories.values()])].find(
      ({ id }) => holding.has(id) && !inView.ownRegions.includes(id),
    )?.id ?? null;
  if (thing.is === "memory" && askedFor === null) {
    return null;
  }
  const look = lookOf(chosen, inView, broughtTo(chosen, inView, room, false, askedFor));
  if (look.memories === null || askedFor === null) {
    return look.memories;
  }
  const shown = new Set(look.came.map((one) => one.memory));
  return withMoreNearby(look.memories, askedFor, ranked.filter(({ id }) => !shown.has(id)).length);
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
