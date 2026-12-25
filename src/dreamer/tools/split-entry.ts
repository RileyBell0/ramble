import { partOf, standIn } from "./stand-in.ts";
import { isReply, type Tool, textOf, yes } from "./tool.ts";

/** One entry made several, in the one memory named. */
export const splitEntry: Tool = (args, area) => {
  const entry = textOf(args["handle"]);
  const parts = Array.isArray(args["parts"]) ? args["parts"].map(partOf) : [];
  const done = standIn(
    "split",
    { handles: [entry], memory: textOf(args["handle_in"]), parts, why: textOf(args["why"]) },
    area,
  );
  return isReply(done) ? done : yes("split", { entry, parts: done.into });
};
