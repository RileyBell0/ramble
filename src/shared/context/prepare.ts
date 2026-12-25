import { prepareMemory } from "./prepare-memory.ts";
import { prepareStretch } from "./prepare-stretch.ts";
import type {
  Block,
  Context,
  Memory,
  MemoryChunk,
  Prepared,
  PreparedBlock,
  PreparedMemory,
  PreparedMemoryChunk,
  Seen,
  Stretch,
} from "./types.ts";
import { frontView } from "./util.ts";

// the memory-showing parts of a context made ready to draw, in the order they are read. The context's reserved ids
// gain a number for anything shown that had none
export function prepare(context: Context): Prepared {
  const seen: Seen = { memories: new Map(), entries: new Map(), ids: context.ids };

  const front = frontView(context);
  const memories = front && { at: front.at, memories: prepareMemories(front.memories, seen) };
  const sources = context.sources.map((source) => ({
    ...source,
    beside: source.beside && prepareMemory(source.beside, seen),
  }));
  const recent = prepareRecent(context, seen);
  // the blocks, in the order they are read: of results that come together, what each brought back is read first
  // (inside the result), then the memory beside each (after the last of them)
  const blocks: PreparedBlock[] = [];
  for (let at = 0; at < context.blocks.length; ) {
    const block = context.blocks[at];
    if (block === undefined) {
      break;
    }
    if (block.kind !== "result") {
      // (the view read first has nothing left to draw at its own place, which is kept: the blocks are counted)
      const drawn = block.kind === "view" && at !== front?.block ? viewMemories(block, seen) : [];
      blocks.push(block.kind === "view" ? { ...block, memories: drawn } : block);
      at += 1;
      continue;
    }
    const together = resultsFrom(context.blocks, at);
    const recalled = together.map((one) => one.recalled && prepareMemories(one.recalled, seen));
    const beside = together.map((one) => one.beside && prepareMemory(one.beside, seen));
    blocks.push(...together.map((one, n) => ({ ...one, recalled: recalled[n] ?? null, beside: beside[n] ?? null })));
    at += together.length;
  }

  return { memories, sources, recent, blocks };
}

// a view's memories ready to draw. One nothing asked for is held back (nothing to draw, nothing counted as seen)
// while every memory in it would be a bare pointer to what is above
function viewMemories(view: Extract<Block, { kind: "view" }>, seen: Seen): PreparedMemoryChunk[] {
  if (view.unasked) {
    const tried = { ...seen, memories: new Map(seen.memories), entries: new Map(seen.entries) };
    const each = prepareMemories(view.memories, tried).flatMap((chunk) =>
      "cluster" in chunk ? chunk.cluster : [chunk],
    );
    // (a bare pointer: nothing under it has changed since, so it would say only "see above")
    const bare = (memory: PreparedMemory): boolean =>
      memory.pointer &&
      memory.content === null &&
      memory.removed.length === 0 &&
      Object.keys(memory.attrs).length === 0;
    if (each.flatMap((one) => ("memories" in one ? one.memories : [one])).every(bare)) {
      return [];
    }
  }
  return prepareMemories(view.memories, seen);
}

// the results that come together from this place on
function resultsFrom(blocks: Block[], from: number): Extract<Block, { kind: "result" }>[] {
  const results: Extract<Block, { kind: "result" }>[] = [];
  for (const block of blocks.slice(from)) {
    if (block.kind !== "result") {
      break;
    }
    results.push(block);
  }
  return results;
}

// memories shown by themselves, with nothing else in view: a memory for the step that summarises it
export function prepareAlone(chunks: MemoryChunk[], ids: Context["ids"]): PreparedMemoryChunk[] {
  return prepareMemories(chunks, { memories: new Map(), entries: new Map(), ids });
}

// a view's memories, stretches and clusters, each prepared in turn
export function prepareMemories(chunks: MemoryChunk[], seen: Seen): PreparedMemoryChunk[] {
  const one = (chunk: Memory | Stretch) =>
    Array.isArray(chunk) ? prepareStretch(chunk, seen) : prepareMemory(chunk, seen);
  return chunks.map((chunk) =>
    !Array.isArray(chunk) && "cluster" in chunk ? { cluster: chunk.cluster.map(one) } : one(chunk),
  );
}

// the recent history shows everything it has, whatever is above it: it is prepared with nothing seen, and what it
// gave is then added to what has been seen, for everything after it
function prepareRecent(context: Context, seen: Seen) {
  const alone: Seen = { memories: new Map(), entries: new Map(), ids: context.ids };
  const recent = prepareStretch(context.recent, alone);
  for (const [databaseId, memory] of alone.memories) {
    seen.memories.set(databaseId, memory);
  }
  for (const [databaseId, entry] of alone.entries) {
    seen.entries.set(databaseId, entry);
  }
  return recent;
}
