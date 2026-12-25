import { fileIn } from "./link.ts";
import { entryNamed, isReply, memoryNamed, no, saidNo, type Tool, textOf, yes } from "./tool.ts";
import { takeFrom } from "./unlink.ts";

/** An entry put in one memory and taken out of another: both, or neither. */
export const moveEntry: Tool = (args, area) => {
  const [fromSaid, toSaid, why] = [textOf(args["handle_from"]), textOf(args["handle_to"]), textOf(args["why"])];
  const entry = entryNamed(textOf(args["handle"]), area);
  if (isReply(entry)) {
    return entry;
  }
  const from = memoryNamed(fromSaid, area);
  if (isReply(from)) {
    return from;
  }
  const to = memoryNamed(toSaid, area);
  if (isReply(to)) {
    return to;
  }
  if (from === to) {
    return no("not-written", {}, `${entry.handle} from ${fromSaid} to ${toSaid}: one memory`);
  }
  const note = { moved_from: from.id, moved_to: to.id, from: fromSaid };
  const answer = area.propose(
    [fileIn(to, entry, why, toSaid, note), takeFrom(from, entry, why, { ...note, to: toSaid })],
    [to],
  );
  return answer.yes
    ? yes("moved", { entry: entry.handle, from: fromSaid, to: toSaid })
    : saidNo(answer.error, area, { memory: fromSaid });
};
