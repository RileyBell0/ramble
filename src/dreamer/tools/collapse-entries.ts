import { partOf, standIn } from "./stand-in.ts";
import { isReply, listOf, no, type Tool, textOf, yes } from "./tool.ts";

/** Several entries made one, in the one memory named. */
export const collapseEntries: Tool = (args, area) => {
  const handles = listOf(args["handles"]);
  if (handles.length === 0) {
    return no("not-written", {}, "a collapse of no entries");
  }
  const done = standIn(
    "collapse",
    { handles, memory: textOf(args["handle_in"]), parts: [partOf(args)], why: textOf(args["why"]) },
    area,
  );
  return isReply(done) ? done : yes("collapsed", { entries: handles.join(", "), new: done.into });
};
