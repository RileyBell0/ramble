import { FADE_DEGREES, NO_FADE } from "../../store/rules.ts";
import { entryNamed, isReply, KEEPING_AREA, memoryNamed, no, saidNo, type Tool, textOf, yes } from "./tool.ts";

/** An entry marked as forgotten in one memory, or the mark taken off. */
export const fadeEntry: Tool = (args, area) => {
  const [handle_in, how_far] = [textOf(args["handle_in"]), textOf(args["how_far"])];
  const entry = entryNamed(textOf(args["handle"]), area);
  if (isReply(entry)) {
    return entry;
  }
  const memory = memoryNamed(handle_in, area);
  if (isReply(memory)) {
    return memory;
  }
  const { handle } = entry;
  if (!FADE_DEGREES.includes(how_far)) {
    return no("not-written", {}, `${handle} in ${handle_in} as ${how_far}: it takes ${FADE_DEGREES.join(" or ")}`);
  }
  const note = { job: KEEPING_AREA, handle, in: handle_in };
  const o = { entry: entry.id, memory: memory.id, degree: how_far, reason: textOf(args["why"]), note };
  const answer = area.propose([{ name: "forgetIn", o }]);
  if (!answer.yes) {
    return saidNo(answer.error, area, { memory: handle_in });
  }
  return how_far === NO_FADE ? yes("unmarked", { handle, handle_in }) : yes("faded", { handle, how_far, handle_in });
};
