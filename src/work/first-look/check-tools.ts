/**
 * The tools of a first look's check: `holds`, `drop` and `unclear`, and to put a line or the description right, one made
 * from each of the read's own tools, so a line put right has the shape it would have been written in.
 */

import type { ToolSpec } from "../../shared/request.ts";
import { said, specsIn } from "./shown.ts";

/** The tool that puts the description right. */
export const PUT_RIGHT_DESCRIPTION = "put_right_description";
/** What the tools that put a line right begin with, before the kind of line it should be. */
export const PUT_RIGHT = "put_right_";

/** `kinds`: the read's tools for a line; `described`: there is a description to check. */
export function checkTools(kinds: readonly ToolSpec[], described: boolean): ToolSpec[] {
  const own = specsIn("read-check-tools");
  const named = (name: string): ToolSpec[] => own.filter((spec) => spec.name === name);
  const texts = textsIn("read-check-put-right");
  return [
    ...named("holds"),
    ...kinds.map((spec) => putRightOf(spec, texts)),
    ...(described ? [descriptionPutRight()] : []),
    ...named("drop"),
    ...named("unclear"),
  ];
}

/** The texts a prompt file holds, by name. */
const textsIn = (name: string): Readonly<Record<string, string>> => JSON.parse(said(name)) as Record<string, string>; // cast: the file is an object of texts

type Parameters = Readonly<{
  properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  required: readonly string[];
}>;

/** One of the read's tools made to put a line right: what slipped comes first. */
function putRightOf(spec: ToolSpec, texts: Readonly<Record<string, string>>): ToolSpec {
  const parameters = spec.parameters as Parameters; // cast: Read's specs are objects with properties
  const properties: Record<string, Readonly<Record<string, unknown>>> = {
    what_slipped: { type: "string", description: texts["what_slipped"] },
    ...parameters.properties,
  };
  for (const field of ["key", "corrects"]) {
    const given = properties[field];
    if (given !== undefined) {
      properties[field] = { ...given, description: texts[field] };
    }
  }
  return {
    ...spec,
    name: `${PUT_RIGHT}${spec.name}`,
    description: `${texts["description"]}${spec.description}`,
    parameters: { ...parameters, properties, required: ["what_slipped", ...parameters.required] },
  };
}

/** What slipped and the key are required; a part of the description left out stands as it was. */
function descriptionPutRight(): ToolSpec {
  const texts = textsIn("read-check-put-right-description");
  const field = (name: string) => ({ type: "string", description: texts[name] });
  return {
    name: PUT_RIGHT_DESCRIPTION,
    description: texts["description"] ?? "",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["what_slipped", "key"],
      properties: {
        what_slipped: field("what_slipped"),
        key: field("key"),
        what_it_is: field("what_it_is"),
        good_for: field("good_for"),
      },
    },
  };
}
