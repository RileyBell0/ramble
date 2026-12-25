import { entriesHeld } from "../changes/places.ts";
import {
  entriesNamed,
  isReply,
  KEEPING_AREA,
  kindGiven,
  listOf,
  memoryNamed,
  no,
  saidNo,
  type Tool,
  textOf,
  yes,
} from "./tool.ts";

/** Dated now, where a gist is otherwise dated as the newest entry it is of. */
const NOW = "now";

/** Entries of a memory, or all of them, given one entry that says what they come to; they are forgotten there. */
export const gistEntries: Tool = (args, area) => {
  const { handles } = area;
  const [handle_in, text, why] = [textOf(args["handle_in"]), textOf(args["text"]), textOf(args["why"])];
  const memory = memoryNamed(handle_in, area);
  if (isReply(memory)) {
    return memory;
  }
  const listed = listOf(args["handles"]);
  const entries = listed.length > 0 ? entriesNamed(listed, area) : allOf(memory.id);
  if (isReply(entries)) {
    return entries;
  }
  if (entries.length === 0) {
    return no("not-written", {}, `a gist in ${handle_in}: no entry to make it of`);
  }
  if (text === "") {
    return no("no-text");
  }

  const [id, [handle = ""]] = [crypto.randomUUID(), handles.nextEntries(1)];
  const answer = area.propose([
    {
      name: "gistEntries",
      o: {
        from: entries.map((one) => one.id),
        memory: memory.id,
        gist: { id, text, kind: kindGiven(args["kind"]), note: { job: KEEPING_AREA, handle } },
        dated: textOf(args["dated"]) === NOW ? NOW : "as the newest of them",
        reason: why,
        note: { job: KEEPING_AREA, in: handle_in },
      },
    },
  ]);
  if (!answer.yes) {
    return saidNo(answer.error, area, { memory: handle_in });
  }
  handles.wrote(memory.id, [id]);
  return yes("gisted", { entries: entries.map((one) => one.handle).join(", "), new: handle, handle_in });

  /** every entry the memory holds with the look's calls made, but for one added since that it was never shown */
  function allOf(id: string) {
    const held = area.pending.read(() => entriesHeld(area.db, id));
    const from = [id, ...area.pending.storeMemories(id)];
    return handles.handlesIn(
      id,
      held.filter((entry) => handles.knows(entry, from)),
    );
  }
};
