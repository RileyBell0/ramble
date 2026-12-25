/**
 * Every call checked before it is run, the same for both sides. A call that could not be read, one naming no tool the
 * side was given, and one whose arguments do not fit its tool's parameters (a required one missing, one of the wrong
 * type, a value outside its listed ones, one the tool does not take) are each answered as the call's result, and not
 * run; the model may call again. Structure only (`lib/call-shape.ts`): what an argument says is never read. A field
 * given as null is taken as left out (a model often writes an optional one so).
 * A call that passes has its id fields read as ids (`idsRead`), so no tool trims or matches case on its own.
 */

import { type CallFault, callFaults, withoutNulls } from "../../lib/call-shape.ts";
import { isObject } from "../../lib/json.ts";
import type { ToolCall } from "../model.ts";
import type { ToolSpec } from "../request.ts";
import { prompt } from "./prompts.ts";

/** What stands between two faults, and between a field's choices. */
const FAULTS_JOIN = "; ";
const CHOICES_JOIN = ", ";

/** One fault in words (`prompts/call_fault-*.md`). */
export function faultSaid(fault: CallFault): string {
  const expected = fault.expected.join(CHOICES_JOIN);
  switch (fault.kind) {
    case "missing":
      return prompt("call_fault-missing", { place: fault.place });
    case "unknown":
      return prompt("call_fault-unknown", { place: fault.place });
    case "type":
      return prompt("call_fault-type", { place: fault.place, expected });
    case "value":
      return prompt("call_fault-value", { place: fault.place, expected });
  }
}

/**
 * The answer to a call whose field names a value outside those it may (`choices`), in the words for a value not listed:
 * for a step that checks the names it was shown itself, the lists being out of its tool's schema so the tools stay the
 * same on every read (the hold read's ids).
 */
export function notListed(place: string, choices: readonly string[]): string {
  const fault: CallFault = { place, kind: "value", expected: choices.map((choice) => JSON.stringify(choice)) };
  return prompt("call_faults", { faults: faultSaid(fault) });
}

/**
 * A call checked against the tools the side was given (`specs`): the call to run, its null fields dropped; or the answer
 * it gets instead. `examples`: a call to each tool as the model writes one (`Reply.examples`): the answer shows the
 * one to the tool it called, or, naming none it has, to its first.
 */
export function checkedCall(
  call: ToolCall,
  specs: readonly ToolSpec[],
  examples: Readonly<Record<string, string>>,
): Readonly<{ call: ToolCall }> | Readonly<{ answer: string }> {
  const example = examples[call.name] ?? examples[specs[0]?.name ?? ""] ?? "";
  const unreadable = (problem: string) => ({ answer: prompt("call_unreadable", { problem, example }) });
  if (call.unreadable !== undefined) {
    return unreadable(call.unreadable);
  }
  if (call.name === "") {
    return unreadable("no tool name");
  }
  const spec = specs.find((one) => one.name === call.name);
  if (spec === undefined) {
    return unreadable(`no tool named ${call.name}`);
  }
  const args = withoutNulls({ ...call.args });
  const faults = callFaults(spec.parameters, args);
  if (faults.length > 0) {
    return { answer: prompt("call_faults", { faults: faults.map(faultSaid).join(FAULTS_JOIN) }) };
  }
  return { call: { ...call, args: idsRead(args) } };
}

/** The fields that name something by its id: `open`'s `message`, `to` (discuss, acknowledge, reply), `forward`'s `id`,
 * `dismiss`'s `source` (an id or a file's path). */
const ID_FIELDS: readonly string[] = ["message", "to", "id", "source"];

/** An id as written, a source's (`S3`), a message's (`C3`) or a shared thing's (`X3`), in any case. A path is not one. */
const ID_SHAPE = /^[scx]\d+$/i;

function idRead(value: string): string {
  const trimmed = value.trim();
  return ID_SHAPE.test(trimmed) ? trimmed.toUpperCase() : trimmed;
}

/**
 * Each field naming an id read as one: its spaces around trimmed and, written as an id in any case, in upper case, so
 * `s3 ` names S3. A path in `source` is trimmed and left as written.
 */
function idsRead(args: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(args).map(([field, value]) => {
      // (`open`'s `ids`, a list of them: each read the same way; and the `id` of each of `share`'s `to_share`)
      if (field === "ids" && Array.isArray(value)) {
        return [field, value.map((one) => (typeof one === "string" ? idRead(one) : one))];
      }
      if (field === "to_share" && Array.isArray(value)) {
        return [
          field,
          value.map((one) =>
            isObject(one) && typeof one["id"] === "string" ? { ...one, id: idRead(one["id"]) } : one,
          ),
        ];
      }
      if (!ID_FIELDS.includes(field) || typeof value !== "string") {
        return [field, value];
      }
      return [field, idRead(value)];
    }),
  );
}
