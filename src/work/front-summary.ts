/** The front summary: a region let go from the thinker's context, put briefly, to stand at the front of its thinking so
 * that it does not begin mid-thought. It is drawn as the cutter is shown the thinking. It is not kept in the store. */

import type { Asking } from "../shared/look.ts";
import { summaryOf } from "../shared/summary-look.ts";
import { workDrawn } from "../thinker/dividing.ts";
import type { Region, Thinking } from "../thinker/room.ts";

const ITS = { part: import.meta.dir, told: "summary", what: "the front summary" };

export function frontSummaryBy(model: Asking) {
  return ({ from, to }: Region, { context, left }: Thinking, stop: AbortSignal): Promise<string> => {
    const drawn = workDrawn(context, Math.max(0, from - left), Math.max(0, to - left)).filter((one) => one !== "");
    return summaryOf(model, ITS, drawn.join("\n"), stop);
  };
}
