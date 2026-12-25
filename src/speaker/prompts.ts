/**
 * The speaker's wording besides its instructions: `prompts/<name>.md`, named by the tool that answers with each. What
 * the tools both sides have answer with is in `../shared/tools/prompts/`.
 */
import { join } from "node:path";
import { wording } from "../lib/wording.ts";

export function prompt(name: string, fields: Readonly<Record<string, string>> = {}): string {
  return wording(join(import.meta.dir, "prompts"), name, fields);
}
