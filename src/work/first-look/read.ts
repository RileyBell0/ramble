/**
 * The first read of a source: a small model writes what it would carry away from it, a line for each thing under a key
 * of its own, and a description of the source. A key or a description given again replaces the one before, which is how
 * the read puts itself right as it goes.
 */

import { wording } from "../../lib/wording.ts";
import { logFor } from "../../log/log.ts";
import { type Asking, look } from "../../shared/look.ts";
import type { ToolCall } from "../../shared/model.ts";
import { namesOf, namesTheSource, PLAIN_WORD, RESERVED_NAMES } from "../../shared/source-is.ts";
import type { Description, FirstLookKept, Line, Met } from "../../shared/work-steps.ts";
import { dated, INSTRUCTIONS, learned, said, sourceView, specsIn, textOf } from "./shown.ts";

const log = logFor("background");

/** The read's tool that describes the source; every other writes a line. */
export const DESCRIPTION = "description";

/** What a line may rest on that is neither the source nor another line. */
const RESTS_ELSEWHERE: readonly string[] = ["general knowledge", "nothing in view"];

export async function read(model: Asking, met: Met, began: number, stop: AbortSignal): Promise<FirstLookKept> {
  const lines = new Map<string, Line>();
  const kept: { description: Description | null } = { description: null };
  const names = namesOf(met);
  /** what these lines rest on that names nothing it could: by the line's key */
  const unplaced = (keys: Iterable<string>): { key: string; on: string }[] =>
    [...keys].flatMap((key) =>
      restsOn(lines.get(key))
        .filter((on) => !namesTheSource(on, names) && !lines.has(on) && !RESTS_ELSEWHERE.includes(on.toLowerCase()))
        .map((on) => ({ key, on })),
    );

  let thisRound: string[] = [];
  let told = false;
  await look(
    model,
    {
      instructions: wording(INSTRUCTIONS, "read"),
      tools: specsIn("read-tools"),
      view: dated(began, said("read-source", { source: sourceView(met) })),
      take(call) {
        if (call.name === DESCRIPTION) {
          const description = describedBy(call);
          const faults = nameFaults(Object.keys(description.identifiedBy));
          if (faults.length > 0) {
            return said("read-call-faults", { faults: faults.join("; ") });
          }
          kept.description = description;
          return said("read-description-kept");
        }
        const key = textOf(call.args["key"]).trim();
        lines.set(key, { kind: call.name, key, fields: { ...call.args, key } });
        thisRound.push(key);
        return learned("record-kept", { key });
      },
      faults: (_call, faults) => said("read-call-faults", { faults }),
      endsOnDone: true,
      // (told once of lines that rest on something it was not shown)
      roundEnd() {
        const found = told ? [] : unplaced(thisRound);
        thisRound = [];
        if (found.length === 0) {
          return null;
        }
        told = true;
        return said("read-unplaced", {
          listed: found.map(({ key, on }) => `'${key}' rests on ${JSON.stringify(on)}`).join("; "),
        });
      },
    },
    stop,
  );
  const wrote = { lines: [...lines.values()], description: kept.description };
  log.happened("a first read was written", { ...wrote, unplaced: unplaced(lines.keys()) });
  return wrote;
}

/** What each thing a line rests on is named by. */
function restsOn(line: Line | undefined): string[] {
  const given = line?.fields["rests_on"];
  return (Array.isArray(given) ? given : []).map((entry: unknown) =>
    textOf(typeof entry === "object" && entry !== null && "on" in entry ? entry.on : entry).trim(),
  );
}

function describedBy({ args }: ToolCall): Description {
  const given = args["identified_by"];
  const names = typeof given === "object" && given !== null ? Object.entries(given) : [];
  const identifiedBy = [...names, ["about", args["about"]] as const]
    .map(([name, value]) => [name.trim(), textOf(value).trim()] as const)
    .filter(([, value]) => value !== "");
  return {
    whatItIs: textOf(args["what_it_is"]).trim(),
    goodFor: textOf(args["good_for"]).trim(),
    identifiedBy: Object.fromEntries(identifiedBy),
  };
}

/** What is wrong with the names it identifies the source by, which are drawn as attributes on its memory. */
const nameFaults = (names: readonly string[]): string[] =>
  names.flatMap((name) =>
    RESERVED_NAMES.includes(name)
      ? [`identified_by: ${JSON.stringify(name)} is one every memory carries for its own use`]
      : PLAIN_WORD.test(name)
        ? []
        : [`identified_by: ${JSON.stringify(name)} is not a plain word`],
  );
