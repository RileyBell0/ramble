/** A stretch of work put briefly by a small model: the region at the front of the thinker's thinking, the turns the
 * speaker lets go. */

import { join } from "node:path";
import { wording } from "../lib/wording.ts";
import { type Asking, look } from "./look.ts";
import { toolSpec } from "./tools/specs.ts";

/**
 * The text of the first call of its one tool, `summary`. Where none came, or an empty one, it is asked once more with
 * the call required; none then either, it fails. `part`: the folder its texts are in; `told`: its instructions there;
 * `what`: the summary it is, for the failure.
 */
export async function summaryOf(
  model: Asking,
  { part, told, what }: Readonly<{ part: string; told: string; what: string }>,
  view: string,
  stop: AbortSignal,
): Promise<string> {
  const ask = async (require: string | null): Promise<string> => {
    let first: string | null = null;
    await look(
      model,
      {
        instructions: wording(join(part, "instructions"), told),
        tools: [
          toolSpec(join(part, "prompts"), "summary", {
            properties: { text: { type: "string" } },
            required: ["text"],
            closed: true,
          }),
        ],
        view,
        take: ({ args }) => {
          first ??= String(args["text"]).trim();
          return undefined;
        },
        asWritten: true,
        require: () => require,
        done: () => first !== null,
        whenCut: "ends",
      },
      stop,
    );
    return first ?? "";
  };
  const text = (await ask(null)) || (await ask("summary"));
  if (text === "") {
    throw new Error(`${what} was not given, asked twice (the second time with its call required)`);
  }
  return text;
}
