import { isReply, KEEPING_AREA, kindOf, memoryNamed, no, saidNo, type Tool, textOf, yes } from "./tool.ts";

/** A memory's name, and what it is about and its kind where they are given. */
export const renameMemory: Tool = (args, area) => {
  const said = textOf(args["handle"]);
  const memory = memoryNamed(said, area);
  if (isReply(memory)) {
    return memory;
  }
  const name = textOf(args["name"]);
  if (name === "") {
    return no("no-name");
  }
  const { made } = memory;
  const [about, kind, reason] = [textOf(args["about"]) || null, kindOf(args["kind"]) || null, textOf(args["why"])];
  if (made !== null && made.toMake !== null) {
    // (one nothing is in yet: it will be made by this name)
    const { o } = made.toMake;
    made.toMake = { ...made.toMake, o: { ...o, name, about: about ?? o.about, kind: kind ?? o.kind, reason } };
    return yes("renamed", { memory: said });
  }
  const note = { job: KEEPING_AREA, handle: said };
  const answer = area.propose([{ name: "renameMemory", o: { memory: memory.id, name, about, kind, reason, note } }]);
  return answer.yes ? yes("renamed", { memory: said }) : saidNo(answer.error, area);
};
