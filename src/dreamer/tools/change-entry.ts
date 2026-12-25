import { entryNamed, isReply, KEEPING_AREA, kindGiven, no, saidNo, type Tool, textOf, yes } from "./tool.ts";

/** An entry's words, everywhere it is held. */
export const changeEntry: Tool = (args, area) => {
  const entry = entryNamed(textOf(args["handle"]), area);
  if (isReply(entry)) {
    return entry;
  }
  const text = textOf(args["text"]);
  if (text === "") {
    return no("no-text");
  }
  const note = { job: KEEPING_AREA, handle: entry.handle };
  const o = { entry: entry.id, text, kind: kindGiven(args["kind"]), reason: textOf(args["why"]), note };
  const answer = area.propose([{ name: "changeEntry", o }]);
  return answer.yes ? yes("changed", { entry: entry.handle }) : saidNo(answer.error, area);
};
