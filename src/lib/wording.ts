/**
 * Reading the wording a model is sent: `<folder>/<name>.md`, read fresh on every call, so an edit reaches the next
 * call; the one newline an editor leaves at the end dropped; `{{field}}` placeholders filled, a missing or extra field
 * an error.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PLACEHOLDER = /\{\{(\w+)\}\}/g;

export function wording(folder: string, name: string, fields: Readonly<Record<string, string>> = {}): string {
  const read = readFileSync(join(folder, `${name}.md`), "utf8").replace(/\r\n?/g, "\n");
  const text = read.endsWith("\n") ? read.slice(0, -1) : read;
  const wanted = new Set([...text.matchAll(PLACEHOLDER)].map(([, field = ""]) => field));
  const given = new Set(Object.keys(fields));
  if (wanted.size !== given.size || [...wanted].some((field) => !given.has(field))) {
    throw new Error(`${name}: placeholders ${[...wanted].join(", ")}, fields ${[...given].join(", ")}`);
  }
  return text.replace(PLACEHOLDER, (_whole, field: string) => fields[field] ?? "");
}
