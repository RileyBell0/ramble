import type { Change } from "../changes/changes.ts";
import type { NamedEntry, NamedMemory } from "../handles.ts";
import { endsNamed, isReply, KEEPING_AREA, no, saidNo, type Tool, textOf, yes } from "./tool.ts";

/** Two things parted: an entry taken out of a memory, or every link between two memories or two entries taken off. */
export const unlink: Tool = (args, area) => {
  const [from, to, why] = [textOf(args["handle_from"]), textOf(args["handle_to"]), textOf(args["why"])];
  const ends = endsNamed(from, to, area);
  if (isReply(ends)) {
    return ends;
  }
  const [a, b] = ends;
  if (a === b) {
    return no("not-written", {}, `${from} from ${to}: one thing`);
  }
  if (a.is === b.is) {
    const o = { from: a.id, to: b.id, reason: why, note: { job: KEEPING_AREA, from, to } };
    const answer = area.propose([{ name: a.is === "memory" ? "unlinkMemories" : "untieEntries", o }]);
    return answer.yes
      ? yes("unlinked", { entry: from, memory: to })
      : saidNo(answer.error, area, { unlinked: { entry: from, from: to } });
  }
  const [entry, memory, said] =
    a.is === "entry" ? [a, b as NamedMemory, to] : [b as NamedEntry, a as NamedMemory, from]; // cast: one of each
  const answer = area.propose([takeFrom(memory, entry, why)]);
  return answer.yes
    ? yes("unlinked", { entry: entry.handle, memory: said })
    : saidNo(answer.error, area, { memory: said });
};

/** The change that takes an entry out of a memory. */
export const takeFrom = (memory: NamedMemory, entry: NamedEntry, why: string, more = {}): Change => {
  const note = { ...more, job: KEEPING_AREA, handle: entry.handle };
  return { name: "takeOut", o: { entry: entry.id, memory: memory.id, reason: why, note } };
};
