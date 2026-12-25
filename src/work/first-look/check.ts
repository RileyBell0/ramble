/**
 * The check of a first read: a small model is shown the source again with what was written of it, and says of each line,
 * and of the description, whether it holds, is unclear, should go, or how it should read. Its last word on each stands;
 * one it says nothing of stands as written.
 */

import { wording } from "../../lib/wording.ts";
import { logFor } from "../../log/log.ts";
import { type Asking, look } from "../../shared/look.ts";
import type { ToolCall } from "../../shared/model.ts";
import type { Description, FirstLookKept, Line, Met } from "../../shared/work-steps.ts";
import { checkTools, PUT_RIGHT, PUT_RIGHT_DESCRIPTION } from "./check-tools.ts";
import { DESCRIPTION } from "./read.ts";
import {
  dated,
  descriptionView,
  INSTRUCTIONS,
  learned,
  linesView,
  said,
  sourceView,
  specsIn,
  textOf,
} from "./shown.ts";

const log = logFor("background");

export async function check(
  model: Asking,
  met: Met,
  began: number,
  { lines, description }: FirstLookKept,
  stop: AbortSignal,
): Promise<FirstLookKept> {
  const kinds = specsIn("read-tools").filter((spec) => spec.name !== DESCRIPTION);
  const lineKeys = new Set(lines.map((line) => line.key));
  const itsKey = descriptionKey(lineKeys);
  const keys = [...lineKeys, ...(description === null ? [] : [itsKey])];
  const wrote = [
    ...(lines.length === 0 ? [] : [linesView(lines)]),
    ...(description === null ? [] : [descriptionView(description, itsKey)]),
  ].join("\n\n");

  /** its last call on each key */
  const word = new Map<string, ToolCall>();
  let told = false;
  await look(
    model,
    {
      instructions: wording(INSTRUCTIONS, "read-check"),
      tools: checkTools(kinds, description !== null),
      view: dated(began, learned("record-check-user", { context: sourceView(met), learnings: wrote })),
      take(call) {
        const key = textOf(call.args["key"]).trim();
        // (a line put right as the description, or the description as a line, is no word on it)
        const forDescription = call.name === PUT_RIGHT_DESCRIPTION;
        if (description !== null && key === itsKey && call.name.startsWith(PUT_RIGHT) && !forDescription) {
          return said("read-check-is-description", { key: `'${key}'` });
        }
        if (lineKeys.has(key) && forDescription) {
          return said("read-check-is-learning", { key: `'${key}'` });
        }
        word.set(key, call);
        return keys.includes(key)
          ? learned("record-check-noted", { key })
          : learned("record-check-unknown", { key: JSON.stringify(key) });
      },
      faults: (_call, faults) => learned("record-check-call-faults", { faults }),
      // (told once of those it has said nothing of)
      unfinished() {
        const left = keys.filter((key) => !word.has(key));
        if (told || left.length === 0) {
          return null;
        }
        told = true;
        return said("read-check-unfinished", { listed: left.map((key) => `'${key}'`).join(", ") });
      },
    },
    stop,
  );
  log.happened("a first read was checked", {
    said: keys.map((key) => {
      const { name, args } = word.get(key) ?? { name: null, args: {} };
      return { ...args, key, said: name };
    }),
  });
  return {
    lines: lines.flatMap((line) => lineAfter(line, word.get(line.key))),
    description: description === null ? null : descriptionAfter(description, word.get(itsKey)),
  };
}

/** The key the description goes by in the check: `description`, or where a line has that key, the first
 * `description-2`, `description-3` ... no line has. */
function descriptionKey(keys: ReadonlySet<string>): string {
  let key = DESCRIPTION;
  for (let n = 2; keys.has(key); n += 1) {
    key = `${DESCRIPTION}-${n}`;
  }
  return key;
}

function lineAfter(line: Line, call: ToolCall | undefined): Line[] {
  if (call?.name === "drop") {
    return [];
  }
  if (call === undefined || !call.name.startsWith(PUT_RIGHT)) {
    return [line];
  }
  const { what_slipped: _, ...fields } = call.args;
  return [{ kind: call.name.slice(PUT_RIGHT.length), key: line.key, fields: { ...fields, key: line.key } }];
}

/** (a part it does not put right stands) */
function descriptionAfter(description: Description, call: ToolCall | undefined): Description | null {
  if (call?.name === "drop") {
    return null;
  }
  if (call?.name !== PUT_RIGHT_DESCRIPTION) {
    return description;
  }
  return {
    ...description,
    whatItIs: textOf(call.args["what_it_is"]).trim() || description.whatItIs,
    goodFor: textOf(call.args["good_for"]).trim() || description.goodFor,
  };
}
