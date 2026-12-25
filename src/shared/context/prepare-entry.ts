import { timeInWords } from "../../lib/dates.ts";
import type { Entry, PreparedEntry, Seen, TieEnd, TieName } from "./types.ts";
import { reservedId, sortByKey } from "./util.ts";

// what an entry resting on what it knew already says it rests on
const GENERAL_KNOWLEDGE = "general knowledge";

// every tie name, in the order they are drawn on an entry
const TIE_ORDER: TieName[] = [
  "changed_by",
  "corrected_by",
  "settled_by",
  "exception_in",
  "continued_by",
  "linked_from",
  "differs",
  "continues",
  "exception_to",
  "adds_to",
  "added_to_by",
  "linked_to",
];

// an entry, against the last version of it seen: the same as then, a pointer; new or changed, drawn. `memoryId`: the
// database id of the memory it is drawn in
export function prepareEntry(entry: Entry, memoryId: string, seen: Seen): PreparedEntry {
  const id = reservedId(seen.ids.entries, entry.databaseId);
  const old = seen.entries.get(entry.databaseId);
  seen.entries.set(entry.databaseId, entry);
  if (old !== undefined && Bun.deepEquals(old, entry)) {
    return { id, pointer: true, attrs: {}, text: null };
  }

  const from = fromAttr(entry, memoryId, seen);
  // the order they are drawn in: its kind, what it rests on, when it was learned, its ties, then any others by name
  const { kind, ...rest } = entry.attrs;
  const attrs = {
    ...(kind === undefined ? {} : { kind }),
    ...(from === null ? {} : { from }),
    learned_at: timeInWords(entry.learnedAt),
    ...tiesToAttrs(entry.ties, seen, memoryId),
    ...sortByKey(rest),
  };
  return { id, pointer: false, attrs, text: entry.text };
}

// what an entry rests on, as its `from`: each entry and memory by its id, each once, then general knowledge.
// Null: nothing to say
function fromAttr(entry: Entry, memoryId: string, seen: Seen): string | null {
  // an entry does not say it came from the memory it is drawn in: inside M2, "from M2" tells the reader nothing
  const isOwnMemory = (cited: TieEnd): boolean => "memory" in cited && cited.memory === memoryId;
  const cited = entry.from.filter((one) => !isOwnMemory(one));

  const said = new Set(cited.map((one) => shownId(one, seen)));
  if (entry.fromGeneralKnowledge) {
    said.add(GENERAL_KNOWLEDGE);
  }
  return said.size === 0 ? null : [...said].join(", ");
}

// ties as attributes, in the order they are drawn: each name with what is at its other ends, by id. `within`: the
// memory these are drawn in, which a tie drawn inside it does not name (inside M2, "continues M2" says nothing)
export function tiesToAttrs(ties: Entry["ties"], seen: Seen, within?: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const name of TIE_ORDER) {
    const ends = (ties[name] ?? []).filter((end) => !("memory" in end && end.memory === within));
    if (ends.length > 0) {
      attrs[name] = ends.map((end) => shownId(end, seen)).join(", ");
    }
  }
  return attrs;
}

// the id an entry or a memory is shown by: "E12", "M4"
function shownId(end: TieEnd, seen: Seen): string {
  return "entry" in end
    ? `E${reservedId(seen.ids.entries, end.entry)}`
    : `M${reservedId(seen.ids.memories, end.memory)}`;
}
