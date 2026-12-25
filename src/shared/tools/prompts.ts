/** The wording both sides' shared tools answer with: `prompts/<name>.md`. */
import { join } from "node:path";
import { wording } from "../../lib/wording.ts";

export function prompt(name: string, fields: Readonly<Record<string, string>> = {}): string {
  return wording(join(import.meta.dir, "prompts"), name, fields);
}
