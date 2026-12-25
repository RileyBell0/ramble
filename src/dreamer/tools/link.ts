import type { Change } from "../changes/changes.ts";
import type { NamedEntry, NamedMemory } from "../handles.ts";
import {
  endsNamed,
  isReply,
  KEEPING_AREA,
  no,
  type Reply,
  saidNo,
  type Tool,
  textOf,
  type Working,
  yes,
} from "./tool.ts";

/** How one entry stands to another: the look's word for it, the store's tie, and whether that is said by the other of
 * the two ("E1 changes E2" is kept as E2 `changed_by` E1). */
const TIES: readonly Readonly<{ word: string; kind: string; byTheOther: boolean }>[] = [
  { word: "adds_to", kind: "adds_to", byTheOther: false },
  { word: "changes", kind: "changed_by", byTheOther: true },
  { word: "settles", kind: "settled_by", byTheOther: true },
  { word: "continues", kind: "continues", byTheOther: false },
  { word: "differs", kind: "differs", byTheOther: false },
  { word: "exception_to", kind: "exception_to", byTheOther: false },
  { word: "corrects", kind: "corrected_by", byTheOther: true },
];
/** Any other word: linked, and how in the look's own words. */
const LINKS_TO = { word: "links_to", kind: "linked_from", byTheOther: true };

/** Two things joined: an entry put in a memory, two memories linked, or one entry tied to another. */
export const link: Tool = (args, area) => {
  const [from, to, why] = [textOf(args["handle_from"]), textOf(args["handle_to"]), textOf(args["why"])];
  const ends = endsNamed(from, to, area);
  if (isReply(ends)) {
    return ends;
  }
  const [a, b] = ends;
  if (a.is === "memory" && b.is === "memory") {
    return linkMemories(a, b, { from, to, why }, area);
  }
  if (a.is === "entry" && b.is === "entry") {
    return tieEntries(a, b, { as: textOf(args["as"]), how: textOf(args["how"]), why }, area);
  }
  const [entry, memory, said] = a.is === "entry" ? [a, b as NamedMemory, to] : [b as NamedEntry, a, from]; // cast: one of each
  const answer = area.propose([fileIn(memory, entry, why, said)], [memory]);
  if (!answer.yes) {
    return saidNo(answer.error, area);
  }
  return yes(answer.already ? "linked-already" : "linked", { entry: entry.handle, memory: said });
};

/** The change that puts an entry in a memory. */
export const fileIn = (memory: NamedMemory, entry: NamedEntry, why: string, to: string, more = {}): Change => {
  const note = { ...more, job: KEEPING_AREA, handle: entry.handle, to };
  return { name: "putIn", o: { entry: entry.id, memory: memory.id, reason: why, note } };
};

function linkMemories(
  a: NamedMemory,
  b: NamedMemory,
  { from, to, why }: Readonly<{ from: string; to: string; why: string }>,
  area: Working,
): Reply {
  if (a === b) {
    return no("not-written", {}, `${from} to ${to}: one memory`);
  }
  const o = { from: a.id, to: b.id, reason: why, note: { job: KEEPING_AREA, from, to } };
  const answer = area.propose([{ name: "linkMemories", o }], [a, b]);
  if (!answer.yes) {
    return saidNo(answer.error, area);
  }
  return yes(answer.already ? "linked-already" : "linked", { entry: from, memory: to });
}

function tieEntries(
  a: NamedEntry,
  b: NamedEntry,
  said: Readonly<{ as: string; how: string; why: string }>,
  area: Working,
): Reply {
  const { as, why } = said;
  if (as === "") {
    return no("no-kind");
  }
  if (a === b) {
    return no("not-written", {}, `${a.handle} to ${b.handle}: one entry`);
  }
  const tie = TIES.find((one) => one.word === as) ?? LINKS_TO;
  // (a word that is none of ours is kept, as how it stands)
  const how = tie !== LINKS_TO ? "" : [as === LINKS_TO.word ? "" : as, said.how].filter((one) => one !== "").join(": ");
  const [from, to] = tie.byTheOther ? [b, a] : [a, b];
  const note = { job: KEEPING_AREA, handle: a.handle, to: b.handle, ...(how === "" ? {} : { how }) };
  const answer = area.propose([
    { name: "tieEntries", o: { kind: tie.kind, how, from: from.id, to: to.id, reason: why, note } },
  ]);
  if (!answer.yes) {
    return saidNo(answer.error, area);
  }
  const reply = (from: string, to: string, kind: string) => ({ entry: from, to, kind });
  const there = answer.found[0]?.tie;
  if (there === undefined) {
    return yes("entry-linked", reply(a.handle, b.handle, tie.word));
  }
  // (tied already: by the same tie, or by one that says they came in the other order, which is said as it stands)
  const { word, byTheOther } = [...TIES, LINKS_TO].find((one) => one.kind === there.kind) ?? LINKS_TO;
  const [first, second] = byTheOther ? [there.to, there.from] : [there.from, there.to];
  const { handles } = area;
  return word === tie.word && word === "differs"
    ? yes("entry-linked-already", reply(a.handle, b.handle, word))
    : yes("entry-linked-already", reply(handles.handleOf(first), handles.handleOf(second), word));
}
