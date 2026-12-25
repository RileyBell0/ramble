import type { NamedMemory } from "../handles.ts";
import { isReply, KEEPING_AREA, kindOf, listOf, memoryNamed, no, saidNo, type Tool, textOf, yes } from "./tool.ts";

/** Several memories made one. */
export const mergeMemories: Tool = (args, area) => {
  const { handles } = area;
  const name = textOf(args["name"]);
  if (name === "") {
    return no("no-name");
  }
  const listed = listOf(args["handles"]);
  const memories = new Set<NamedMemory>();
  for (const said of listed) {
    const memory = memoryNamed(said, area);
    if (isReply(memory)) {
      return memory;
    }
    memories.add(memory);
  }
  if (memories.size < 2) {
    return no("not-written", {}, `a merge of ${listed.join(", ") || "nothing"}: fewer than two memories`);
  }

  const [key, id, ids] = [handles.nextKey(), crypto.randomUUID(), [...memories].map((one) => one.id)];
  const answer = area.propose(
    [
      {
        name: "mergeMemories",
        o: {
          id,
          memories: ids,
          name,
          about: textOf(args["about"]),
          kind: kindOf(args["kind"]),
          reason: textOf(args["why"]),
          note: { job: KEEPING_AREA, key, handles: listed },
        },
      },
    ],
    [...memories],
  );
  if (!answer.yes) {
    return saidNo(answer.error, area);
  }
  const reply = yes("merged", { memories: listed.join(", "), new: key });
  handles.merged(ids, id);
  handles.makes(key, id, reply.said, null);
  return reply;
};
