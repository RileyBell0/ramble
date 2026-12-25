import { isReply, KEEPING_AREA, memoryNamed, saidNo, type Tool, textOf, yes } from "./tool.ts";

/**
 * A memory deleted. It goes with what the look was shown the memory held, so that one which has gained an entry since
 * is not deleted unseen: the delete is cancelled as the area lands, and the look asked again (`Pending.land`).
 */
export const deleteMemory: Tool = (args, area) => {
  const said = textOf(args["handle"]);
  const memory = memoryNamed(said, area);
  if (isReply(memory)) {
    return memory;
  }
  if ((memory.made?.toMake ?? null) === null) {
    const from = area.pending.storeMemories(memory.id);
    const shown = [...new Set([memory.id, ...from].flatMap((one) => area.handles.shownHeld(one)))];
    const note = { job: KEEPING_AREA, handle: said };
    // (`before` is read as the area's changes are made)
    const o = { memory: memory.id, reason: textOf(args["why"]), note, shown, before: [] };
    const answer = area.propose([{ name: "deleteMemory", o }]);
    if (!answer.yes) {
      return saidNo(answer.error, area);
    }
  }
  memory.gone = true;
  return yes("deleted", { memory: said });
};
