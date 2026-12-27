import { timeInWords } from "../../lib/dates.ts";
import type { Context, Memory, MemoryChunk, SortedEnds, TieEnd } from "./types.ts";

// the number reserved for a memory or an entry in `ids`. One with none is given the lowest that is free, and holds
// it from then on
export function reservedId(ids: Map<string, number>, databaseId: string): number {
  const held = ids.get(databaseId);
  if (held !== undefined) {
    return held;
  }
  const taken = new Set(ids.values());
  let number = 1;
  while (taken.has(number)) {
    number += 1;
  }
  ids.set(databaseId, number);
  return number;
}

// the ends of one kind of tie as a sorted set: in order of id, each once
export function sortedEnds(ends: TieEnd[]): SortedEnds {
  const id = (end: TieEnd): string => ("entry" in end ? end.entry : end.memory);
  const sorted = ends
    .toSorted((a, b) => id(a).localeCompare(id(b)))
    .filter((end, at, all) => all.findIndex((other) => id(other) === id(end)) === at);
  return sorted as unknown as SortedEnds; // cast: the one place a list becomes a sorted one
}

// an object with its keys in order
export function sortByKey(attrs: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(attrs).toSorted(([a], [b]) => a.localeCompare(b)));
}

/** When something began and ended, as attributes, in words: the end only where it reads differently from the start. */
export function whenAttrs(started: Temporal.Instant, ended: Temporal.Instant): Record<string, string> {
  const [start, end] = [timeInWords(started), timeInWords(ended)];
  return end === start ? { start } : { start, end };
}

/** Every memory these chunks hold, in their order. */
export function memoriesIn(chunks: readonly MemoryChunk[]): Memory[] {
  return chunks.flatMap((chunk) =>
    Array.isArray(chunk)
      ? chunk
      : "cluster" in chunk
        ? chunk.cluster.flatMap((one) => (Array.isArray(one) ? one : [one]))
        : [chunk],
  );
}

/** The view a context is read with first, before its sources: the one kept at its front, or else the oldest big view
 * among its blocks (`block`: its place there, where it is then not drawn a second time). */
export function frontView(
  context: Context,
): { at: Temporal.Instant; memories: MemoryChunk[]; block: number | null } | null {
  if (context.memories !== null) {
    return { ...context.memories, block: null };
  }
  const block = context.blocks.findIndex((one) => one.kind === "view" && one.atCut);
  const view = context.blocks[block];
  return view?.kind === "view" ? { at: view.at, memories: view.memories, block } : null;
}

/**
 * The context as the thinker's state is read from it: without the memories brought to it (views, small looks, what its
 * cues fetched, the memory beside a source), so what was brought does not choose what is brought next. What it recalled
 * itself stays, and so does its recent history, which is what it has done. A view keeps its place, with nothing in it: the
 * blocks are counted. Its ids are its own, so drawing it reserves no number in the thinker's.
 */
export function withoutBrought(context: Context): Context {
  const { memories, entries, sources } = context.ids;
  return {
    ...context,
    ids: { memories: new Map(memories), entries: new Map(entries), sources: new Set(sources) },
    memories: null,
    sources: context.sources.map((source) => ({ ...source, beside: null })),
    blocks: context.blocks.map((block) =>
      block.kind === "view" ? { ...block, memories: [] } : block.kind === "result" ? { ...block, beside: null } : block,
    ),
  };
}

/** Every memory a context shows, in the order drawn: its first view, those beside its sources, its recent history, and
 * those brought since. */
export function memoriesShown(context: Context): Memory[] {
  const front = frontView(context);
  return [
    ...memoriesIn(front?.memories ?? []),
    ...context.sources.flatMap((source) => (source.beside === null ? [] : [source.beside])),
    ...context.recent,
    ...context.blocks.flatMap((block, at) =>
      block.kind === "view"
        ? at === front?.block
          ? []
          : memoriesIn(block.memories)
        : block.kind === "result"
          ? [...memoriesIn(block.recalled ?? []), ...(block.beside === null ? [] : [block.beside])]
          : [],
    ),
  ];
}
