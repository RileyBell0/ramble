/** One memory's summary asked of a model: its summary, what it may help with, its gist and its one line. */

import { TooLongError } from "../driver/driver.ts";
import { wording } from "../lib/wording.ts";
import { type Asking, CutForLength, look } from "../shared/look.ts";
import type { ToolCall } from "../shared/model.ts";
import { list, text } from "./fields.ts";
import { INSTRUCTIONS, said } from "./shown.ts";
import { specsIn } from "./specs.ts";

/** The four parts, or why there are none (`called`: whether it made any call at all). */
type SummaryRead =
  | Readonly<{ holds: string; helps: string; gist: string; line: string }>
  | Readonly<{ failed: string; called: boolean }>;

const ONE_CALL = "summarise";
const NO_CALL = "the look made no summary call";

/**
 * The read of one memory: the four parts in one call. A call with a part left empty is answered with which, and may
 * be made again in the same look; where the look ends with none kept, one more look, the call required. No part is
 * kept without the others.
 */
async function readInOneCall(model: Asking, message: string, stop: AbortSignal): Promise<SummaryRead> {
  let kept: { holds: string; gist: string; line: string; needs: string[] } | null = null;
  let refused = "";
  let calls = 0;
  const ask = (required: string | null): Promise<unknown> =>
    look(
      model,
      {
        instructions: wording(INSTRUCTIONS, "memory-summary-flash"),
        whenCut: { fails: "a memory summary" },
        tools: specsIn("memory-summary-flash-tools"),
        view: said("memory-summary-user", { memory: message }),
        take: (call: ToolCall): string => {
          calls += 1;
          const part = (name: string): string => text(call.args[name]).trim();
          const needs = call.args["may_help_with"];
          const listed = Array.isArray(needs) ? list(needs).map((need) => text(need).trim()) : [];
          const empty = ["summary", "gist", "line"].find((name) => part(name) === "");
          if (empty !== undefined || listed.length === 0 || listed.some((need) => need === "")) {
            refused = empty !== undefined ? `its ${empty} came back empty` : "its needs came back empty";
            return said(empty !== undefined ? "memory-summary-refused" : "memory-summary-needs-refused", {
              why: refused,
            });
          }
          kept = { holds: part("summary"), gist: part("gist"), line: part("line"), needs: listed };
          return said("memory-summary-kept-alone");
        },
        faults: (_call, why) => {
          refused = why;
          return said("memory-summary-refused", { why });
        },
        done: () => kept !== null,
        require: () => required,
      },
      stop,
    );
  await ask(null);
  if (kept === null) {
    await ask(ONE_CALL);
  }
  // (read through a function: the compiler does not see `take` set it)
  const made = ((): { holds: string; gist: string; line: string; needs: string[] } | null => kept)();
  if (made === null) {
    return {
      failed:
        refused === ""
          ? `${NO_CALL}; required, the second look made none either`
          : `asked twice, the call was refused: ${refused}`,
      called: calls > 0,
    };
  }
  return { holds: made.holds, helps: made.needs.join("\n"), gist: made.gist, line: made.line };
}

/** One of the summary call's own arguments written out as markup inside a part: `<parameter name="gist">` and so on. */
const OWN_MARKUP = /<(?:[a-z]+:)?parameter\s+name="?(?:summary|gist|line|may_help_with)\b/;

/**
 * A read asked once more, the same request made again from the start, in two cases: its reply was cut for length, or
 * a part carries the call's own arguments as markup. A second reply cut for length fails the region; a
 * second read carrying the markup is a summary not made, the standing one left as it was. And where the memory's
 * message is longer than the model takes, it is a summary not made, said so.
 */
export async function readSummary(model: Asking, message: string, stop: AbortSignal): Promise<SummaryRead> {
  const marked = (made: SummaryRead): boolean =>
    !("failed" in made) && [made.holds, made.gist, made.line, made.helps].some((part) => OWN_MARKUP.test(part));
  try {
    let why = "its reply was cut for length";
    try {
      const first = await readInOneCall(model, message, stop);
      if (!marked(first)) {
        return first;
      }
      why = "its parts carried the call's own arguments as markup";
    } catch (error) {
      if (!(error instanceof CutForLength) || stop.aborted) {
        throw error;
      }
    }
    const second = await readInOneCall(model, message, stop);
    return marked(second) ? { failed: `asked twice, ${why} each time`, called: true } : second;
  } catch (error) {
    if (error instanceof TooLongError) {
      return { failed: `its message was longer than the model takes (${error.message})`, called: true };
    }
    throw error;
  }
}
