/** What the two reads of a first look are shown, and their texts, read fresh. */

import { join } from "node:path";
import { clockTime, longDate } from "../../lib/dates.ts";
import { wording } from "../../lib/wording.ts";
import { xmlAttr, xmlText } from "../../lib/xml.ts";
import type { ToolSpec } from "../../shared/request.ts";
import { knownOf } from "../../shared/source-is.ts";
import type { Description, Line, Met } from "../../shared/work-steps.ts";

export const INSTRUCTIONS = join(import.meta.dir, "..", "instructions");
const PROMPTS = join(import.meta.dir, "..", "prompts");
/** (the date line and the check's answers are the ones learning's steps are given) */
const LEARNING_PROMPTS = join(import.meta.dir, "..", "..", "learning", "prompts");

type Fields = Readonly<Record<string, string>>;
export const said = (name: string, fields: Fields = {}): string => wording(PROMPTS, name, fields);
export const learned = (name: string, fields: Fields = {}): string => wording(LEARNING_PROMPTS, name, fields);

/** The tools a prompt file lists. */
export const specsIn = (name: string): ToolSpec[] => JSON.parse(said(name)) as ToolSpec[]; // cast: the file is a list of specs

/** What a read is shown, under the date the thinker began that bit of work (`began`, seconds). */
export const dated = (began: number, view: string): string =>
  `${learned("reader-today", { day: longDate(began), time: clockTime(began) })}\n\n${view}`;

/** A text field as given, else "". */
export const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * The source: the call that brought it, where one did, and in `<source>` what came back as the thinker was shown it. On
 * `<source>`, what code knows of it already (its kind, a file's path).
 */
export function sourceView(met: Met): string {
  const known = knownOf(met.source)
    .map(([name, value]) => ` ${name}="${xmlAttr(value)}"`)
    .join("");
  return [
    ...(met.call === undefined
      ? []
      : [`<call tool="${xmlAttr(met.call.name)}">${xmlText(JSON.stringify(met.call.args))}</call>`]),
    `<source${known}>`,
    met.shown ?? xmlText(met.text),
    "</source>",
  ].join("\n");
}

/** An element holding text, escaped; null: nothing inside. An attribute with no value is left out. */
function textEl(tag: string, attrs: Readonly<Record<string, string | null>>, inner: string | null): string {
  const pairs = Object.entries(attrs)
    .flatMap(([name, value]) => (value === null ? [] : [` ${name}="${xmlAttr(value)}"`]))
    .join("");
  return inner === null ? `<${tag}${pairs}/>` : `<${tag}${pairs}>${xmlText(inner)}</${tag}>`;
}

/** The fields drawn in elements of their own, before the rest. */
const OWN_TAGS = new Set(["handle", "key", "text", "rests_on", "about"]);
const TAG_NAME = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

const records = (value: unknown): Readonly<Record<string, unknown>>[] =>
  Array.isArray(value) ? value.filter((one) => typeof one === "object" && one !== null && !Array.isArray(one)) : [];

/** The lines the read wrote, as the check is shown them, each by its key. */
export function linesView(lines: readonly Line[]): string {
  const listed = lines.map(({ kind, key, fields }) => {
    const parts = [textEl("text", {}, textOf(fields["text"]))];
    for (const entry of records(fields["rests_on"])) {
      const on = textOf(entry["on"]);
      const words = (Array.isArray(entry["words"]) ? entry["words"] : []).map((one) =>
        textEl("words", {}, textOf(one)),
      );
      parts.push(
        words.length === 0
          ? textEl("rests_on", { on }, null)
          : `<rests_on on="${xmlAttr(on)}">${words.join("")}</rests_on>`,
      );
    }
    for (const entry of records(fields["about"])) {
      const of = textOf(entry["kind"]);
      parts.push(textEl("about", { kind: of === "" ? null : of }, textOf(entry["name"])));
    }
    for (const [field, value] of Object.entries(fields)) {
      if (OWN_TAGS.has(field)) {
        continue;
      }
      for (const one of Array.isArray(value) ? value : [value]) {
        const shown = typeof one === "string" ? one : JSON.stringify(one);
        parts.push(TAG_NAME.test(field) ? textEl(field, {}, shown) : textEl("field", { name: field }, shown));
      }
    }
    return [`<learning handle="${xmlAttr(key)}" kind="${xmlAttr(kind)}">`, ...parts, "</learning>"].join("\n");
  });
  return ["<learnings>", listed.join("\n\n"), "</learnings>"].join("\n");
}

/** The description, beside the lines. */
export function descriptionView(description: Description, key: string): string {
  return [
    `<description handle="${xmlAttr(key)}">`,
    `<what_it_is>${xmlText(description.whatItIs)}</what_it_is>`,
    `<good_for>${xmlText(description.goodFor)}</good_for>`,
    "</description>",
  ].join("\n");
}
