/**
 * The jotting call, learning's first step: what the thinker learned over the region, jotted down in prose the way it
 * would for itself, a jotting to a line. One request, no tools, on its own route. Its instructions are a worked example, a
 * stretch of work and the jottings made of it (`instructions/record-jotting.md`); what it is shown is the view cut at the
 * end of `<learning_from>`, then in `<after>` the opening of the working that came next (`RegionView.jotting`).
 *
 * Its answer is handed on whole, as it came: a model may add headers or lay the lines out in ways no rule foresees, so
 * the filing step, a model too, picks the jottings out of it (`file.ts`).
 *
 * Made once more where it came back empty. A reply cut for length is not made again: it ends the run as failed, as it does
 * in any learning step. A call that failed is the driver's to send again, not the step's: a second try here would double
 * every resend of the driver's.
 */

import { wording } from "../lib/wording.ts";
import { type Asking, CutForLength } from "../shared/look.ts";
import { INSTRUCTIONS, type RegionView } from "./shown.ts";

/** The jotting call's answer: the jottings as written; "" where both tries came back empty. */
export async function jot(model: Asking, view: RegionView, stop: AbortSignal): Promise<string> {
  const once = async (): Promise<string> => {
    const reply = await model(
      {
        messages: [
          { role: "system", kind: "instructions", content: wording(INSTRUCTIONS, "record-jotting") },
          { role: "user", kind: "view", content: view.jotting },
        ],
        tools: [],
      },
      stop,
    );
    if (reply.stopped === "length") {
      throw new CutForLength(`Record did not do its work: its jotting call ended "cut for length"`);
    }
    return reply.text.trim();
  };
  const first = await once();
  return first !== "" ? first : once();
}
