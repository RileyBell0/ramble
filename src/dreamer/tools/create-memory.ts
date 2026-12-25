import type { ChangeOf } from "../changes/changes.ts";
import { entriesNamed, isReply, KEEPING_AREA, kindOf, listOf, no, saidNo, type Tool, textOf, yes } from "./tool.ts";

/** A memory made, with the entries listed put in it. With none listed it is made once a call puts something in it or
 * links it, so one never used is never written. */
export const createMemory: Tool = (args, area) => {
  const { handles } = area;
  const [given, name, why] = [textOf(args["handle_new"]), textOf(args["name"]), textOf(args["why"])];
  if (name === "") {
    return no("no-name");
  }
  const named = given === "" ? null : handles.find(given);
  if (named !== null) {
    return named.is === "memory" && named.made !== null
      ? no("already-created", { key: given })
      : no("names-a-memory", { key: given });
  }
  const listed = listOf(args["handles"]);
  const entries = entriesNamed(listed, area);
  if (isReply(entries)) {
    return entries;
  }

  const key = given || handles.nextKey();
  const id = crypto.randomUUID();
  const make: ChangeOf<"makeMemory"> = {
    name: "makeMemory",
    o: {
      id,
      name,
      about: textOf(args["about"]),
      kind: kindOf(args["kind"]),
      reason: why,
      note: { job: KEEPING_AREA, key },
    },
  };
  if (entries.length === 0) {
    const reply = yes("created", { key });
    handles.makes(key, id, reply.said, make);
    return reply;
  }
  const answer = area.propose([
    make,
    ...entries.map((entry): ChangeOf<"putIn"> => {
      const note = { job: KEEPING_AREA, key, handle: entry.handle };
      return { name: "putIn", o: { entry: entry.id, memory: id, reason: why, note } };
    }),
  ]);
  if (!answer.yes) {
    return saidNo(answer.error, area);
  }
  const reply = yes("created-with", { key, entries: listed.join(", ") });
  handles.makes(key, id, reply.said, null);
  return reply;
};
