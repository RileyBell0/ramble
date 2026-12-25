/**
 * `note`: a working note of the side's own (the speaker's `note` runs this too), written to the file under `~/notes/` its
 * `path` names, or rewritten in place where it is there. The write is made in its container. The call's result is the
 * file as written, read back: the same source, by its path, as any later `read` of it.
 */

import { notePath, type WriteNote } from "../shared/tools/note.ts";
import { prompt } from "../shared/tools/prompts.ts";

/** What a `note` comes to: the file written (its path in its one form, and its text read back), or the answer why
 * not (a path not under `~/notes/`, or the container's own refusal). */
export async function note(
  args: Readonly<Record<string, unknown>>,
  write: WriteNote,
  notesAt: string,
  stop: AbortSignal,
): Promise<{ path: string; text: string } | { answer: string }> {
  const asText = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value ?? ""));
  const given = asText(args["path"]);
  const path = notePath(given, notesAt);
  if (path === null) {
    return { answer: prompt("note_not-under-notes", { path: given.trim() }) };
  }
  const wrote = await write(path, asText(args["text"]), stop);
  return "said" in wrote ? { answer: wrote.said } : { path, text: wrote.kept };
}
