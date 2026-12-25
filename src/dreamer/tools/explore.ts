import { exploreXml } from "../area-form.ts";
import { no, type Tool, textOf } from "./tool.ts";

/** A memory whole, and what lies around it, as the store stands. One a call here made, which the store does not hold
 * yet, is answered as that call was; an entry's handle gives the memory it was met in. */
export const explore: Tool = (args, { db, handles }) => {
  const said = textOf(args["handle"]);
  const named = handles.find(said);
  if (named === null || (named.is === "memory" && named.gone)) {
    return no("no-memory", { memory: said || "(none named)" });
  }
  const id = named.is === "memory" ? named.id : named.metIn;
  const made = handles.madeHere().find((one) => one.id === id)?.made;
  return { said: made?.said ?? exploreXml(db, handles, id), refused: null };
};
