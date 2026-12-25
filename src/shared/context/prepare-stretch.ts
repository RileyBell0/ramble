import { timeInWords } from "../../lib/dates.ts";
import { prepareMemory } from "./prepare-memory.ts";
import type { PreparedStretch, Seen, Stretch } from "./types.ts";

// a run of consecutive regions: when it began and ended, and each of its memories prepared in turn
export function prepareStretch(stretch: Stretch, seen: Seen): PreparedStretch {
  const first = stretch.at(0);
  const last = stretch.at(-1);
  return {
    started: first === undefined ? null : timeInWords(first.started),
    ended: last === undefined ? null : timeInWords(last.ended),
    memories: stretch.map((memory) => prepareMemory(memory, seen)),
  };
}
