import { memoriesHolding } from "../changes/places.ts";
import {
  entriesNamed,
  isReply,
  KEEPING_AREA,
  kindGiven,
  memoryNamed,
  no,
  type Reply,
  saidNo,
  textOf,
  type Working,
} from "./tool.ts";

/**
 * A split or a collapse: in the one memory named, the entries written stand in place of those named. Every other memory
 * that holds one of those keeps it as it was; one that no memory holds now can be named no more.
 */
export function standIn(
  by: "split" | "collapse",
  o: Readonly<{
    handles: readonly string[];
    memory: string;
    parts: readonly Readonly<{ text: string; kind: string | null }>[];
    why: string;
  }>,
  area: Working,
): Readonly<{ into: string }> | Reply {
  const { handles } = area;
  const entries = entriesNamed(o.handles, area);
  if (isReply(entries)) {
    return entries;
  }
  const memory = memoryNamed(o.memory, area);
  if (isReply(memory)) {
    return memory;
  }
  if (o.parts.length === 0 || o.parts.some((part) => part.text === "")) {
    return no("no-text");
  }

  const from = entries.map((one) => one.id);
  const written = handles.nextEntries(o.parts.length);
  const ids = o.parts.map(() => crypto.randomUUID());
  const note = { job: KEEPING_AREA };
  const parts = o.parts.map((part, at) => ({ ...part, id: ids[at] ?? "", note: { ...note, handle: written[at] } }));
  const answer = area.propose(
    [{ name: "replaceEntries", o: { by, from, memory: memory.id, parts, reason: o.why, note } }],
    [],
    () => from.map((id) => memoriesHolding(area.db, id)[0] ?? null),
  );
  if (!answer.yes) {
    return saidNo(answer.error, area, { memory: o.memory });
  }
  const into = written.join(", ");
  handles.wrote(memory.id, ids);
  for (const [at, entry] of entries.entries()) {
    const elsewhere = answer.read[at] ?? null;
    if (elsewhere === null) {
      entry.gone = { by, into };
    } else if (entry.metIn === memory.id) {
      handles.meet(entry, elsewhere);
    }
  }
  return { into };
}

export const partOf = (value: unknown): { text: string; kind: string | null } => {
  const part = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {}; // cast: an object
  return { text: textOf(part["text"]), kind: kindGiven(part["kind"]) };
};
