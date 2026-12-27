import { timeInWords } from "../../lib/dates.ts";
import { prepareEntry, tiesToAttrs } from "./prepare-entry.ts";
import type { Entry, Memory, PreparedEntry, PreparedGroup, PreparedMemory, Seen } from "./types.ts";
import { reservedId, sortByKey, whenAttrs } from "./util.ts";

// how much of a memory each level shows
const FULLNESS = { whole: 3, summary: 2, gist: 1, line: 0 };

// a memory, against the last version of it seen: drawn the first time it is seen, or the first time this fully;
// after that a pointer, at the level it stands at, with only what has changed in it since
export function prepareMemory(memory: Memory, seen: Seen): PreparedMemory {
  const id = reservedId(seen.ids.memories, memory.databaseId);
  const old = seen.memories.get(memory.databaseId);

  if (old === undefined || FULLNESS[memory.level] > FULLNESS[old.level]) {
    seen.memories.set(memory.databaseId, memory);
    const content = memory.level === "whole" ? preparedEntries(memory, seen) : memory.summaries[memory.level];
    // (a pointer says no time: what it points at has it)
    const when = memory.when === undefined ? {} : whenAttrs(memory.when.started, memory.when.ended);
    const attrs = { ...memoryAttrs(memory, seen), ...when };
    return { id, pointer: false, attrs, level: memory.level, content, removed: [] };
  }

  // one only listed here, by its line, is listed by its id alone where it is in view above; its line again where
  // that is all it was shown by and its words have changed
  if (memory.level === "line") {
    const changed = old.level === "line" && memory.summaries.line !== old.summaries.line;
    seen.memories.set(memory.databaseId, { ...memory, level: old.level });
    return {
      id,
      pointer: true,
      attrs: {},
      level: "line",
      content: changed ? memory.summaries.line : null,
      removed: [],
    };
  }

  // (it stays at the level it was shown at above, whatever level this place asked for)
  const level = old.level;
  // (a pointer says its memory's ties only where they have changed since)
  const attrs = Bun.deepEquals(old.ties, memory.ties) ? {} : tiesToAttrs(memory.ties, seen);
  seen.memories.set(memory.databaseId, { ...memory, level });
  if (level === "whole") {
    const content = changedEntries(old, memory, seen);
    return { id, pointer: true, attrs, level, content, removed: removedEntries(old, memory, seen) };
  }
  const changed = memory.summaries[level] !== old.summaries[level];
  return { id, pointer: true, attrs, level, content: changed ? memory.summaries[level] : null, removed: [] };
}

// a memory's attributes in the order they are drawn: its kind, the others by name, then its ties as a whole
function memoryAttrs(memory: Memory, seen: Seen): Record<string, string> {
  const { kind, ...rest } = memory.attrs;
  return { ...(kind === undefined ? {} : { kind }), ...sortByKey(rest), ...tiesToAttrs(memory.ties, seen) };
}

// every entry a memory holds, as it is in the context, whichever part of the memory it is in
function rawEntries(memory: Memory): Entry[] {
  return [...(memory.firstLook?.entries ?? []), ...memory.entries, ...memory.addedLater];
}

// every entry of a memory prepared, for drawing it whole: its first look in a group saying when it was read, its entries, then those
// added later in a group of their own
function preparedEntries(memory: Memory, seen: Seen): (PreparedEntry | PreparedGroup)[] {
  const each = (entries: Entry[]): PreparedEntry[] =>
    entries.map((entry) => prepareEntry(entry, memory.databaseId, seen));
  const first = memory.firstLook;
  return [
    ...(first === null
      ? []
      : [{ group: "first_look", attrs: { read: timeInWords(first.read) }, entries: each(first.entries) }]),
    ...each(memory.entries),
    ...(memory.addedLater.length === 0 ? [] : [{ group: "added_later", attrs: {}, entries: each(memory.addedLater) }]),
  ];
}

// under a pointer: the entries it has gained (drawn, or pointed at where they are in view elsewhere) and those it
// had that have changed (drawn again), listed plainly whichever part of it they are in. Null: none
function changedEntries(old: Memory, memory: Memory, seen: Seen): PreparedEntry[] | null {
  const had = new Map(rawEntries(old).map((entry) => [entry.databaseId, entry]));
  const changed: PreparedEntry[] = [];
  for (const entry of rawEntries(memory)) {
    // (as it was here, and last seen in another memory that says other attributes of it: fading there, say, not here)
    const last = seen.entries.get(entry.databaseId);
    const sameHere = Bun.deepEquals(had.get(entry.databaseId), entry);
    if (sameHere && last !== undefined && Bun.deepEquals({ ...last, attrs: entry.attrs }, entry)) {
      continue;
    }
    const prepared = prepareEntry(entry, memory.databaseId, seen);
    if (!had.has(entry.databaseId) || !prepared.pointer) {
      changed.push(prepared);
    }
  }
  return changed.length === 0 ? null : changed;
}

// under a pointer: the ids of the entries it had that it no longer has
function removedEntries(old: Memory, memory: Memory, seen: Seen): number[] {
  const had = new Set(rawEntries(old).map((entry) => entry.databaseId));
  const has = new Set(rawEntries(memory).map((entry) => entry.databaseId));
  return [...had.difference(has)].map((databaseId) => reservedId(seen.ids.entries, databaseId));
}
