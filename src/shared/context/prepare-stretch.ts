import { prepareMemory } from "./prepare-memory.ts";
import type { PreparedStretch, Seen, Stretch } from "./types.ts";
import { whenAttrs } from "./util.ts";

// a run of consecutive regions: when it began and ended, and each of its memories prepared in turn
export function prepareStretch(stretch: Stretch, seen: Seen): PreparedStretch {
  const first = stretch.at(0);
  const last = stretch.at(-1);
  return {
    attrs: first === undefined || last === undefined ? {} : whenAttrs(first.started, last.ended),
    memories: stretch.map((memory) => prepareMemory(memory, seen)),
  };
}
