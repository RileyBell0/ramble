/** A learning step's tool specs, read fresh from its prompts. */

import type { ToolSpec } from "../shared/request.ts";
import { said } from "./shown.ts";

/**
 * A JSON list of tool specs from a prompt file. The handles a look may name are not put into the schema: the tools would
 * then differ on nearly every look and, where a provider reads tools ahead of the instructions, the instructions would
 * never be read from its cache. The view shows them, and each step checks a name when it takes the call.
 */
export function specsIn(name: string): ToolSpec[] {
  return JSON.parse(said(name)) as ToolSpec[]; // cast: the file is a list of specs
}
