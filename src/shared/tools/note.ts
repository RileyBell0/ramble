/**
 * `note`, the same for the thinker and the speaker: a working note of the side's own, written to the file under
 * `~/notes/` its `path` names, or rewritten in place where it is there (never a second copy). The path is checked here,
 * the write is made in the side's container (`WriteNote`, `container/connection.ts`), and the note is kept as its file:
 * the call's result is the file as written, read back, and the same source (by its path) as any later `read` of it.
 */

/** Where every note is, in its one form. */
const NOTES_HOME = "~/notes";

/**
 * The note written in the side's container: `text` to the file `path` (`~/notes/...`) names, read back (`kept`). The
 * container's own refusal (a link, not a plain file, a write the file system refuses) is its answer (`said`), given
 * back as the call's result; it rejects only where our own code fails (as `Tools`).
 */
export type WriteNote = (
  path: string,
  text: string,
  stop: AbortSignal,
) => Promise<Readonly<{ kept: string }> | Readonly<{ said: string }>>;

/**
 * A note's path as given, in its one form (`~/notes/...`: quotes, `./` and doubled or `.` parts dropped, `\` as `/`),
 * `..` taken as it reads; null where it does not stay under `~/notes/`. Notes are written only under `~/notes/`, so a
 * path may name its file there any of three ways and all write the one file: from `~/notes/`; written out in full under
 * the notes' absolute home in the side's container (`notesAt`), the form `read` takes too; or from inside the notes, as
 * any path that starts at neither the home nor the root (`plan.md` is `~/notes/plan.md`, and `notes/plan.md` is
 * `~/notes/notes/plan.md`). Where links lead is the container's to refuse (`WriteNote`).
 */
export function notePath(given: string, notesAt?: string): string | null {
  const trimmed = given
    .trim()
    .replace(/^[`"']+|[`"']+$/g, "")
    .replace(/\\/g, "/");
  const asked =
    notesAt !== undefined && (trimmed === notesAt || trimmed.startsWith(`${notesAt}/`))
      ? `${NOTES_HOME}${trimmed.slice(notesAt.length)}`
      : trimmed.startsWith("/") || trimmed.startsWith("~")
        ? trimmed
        : `${NOTES_HOME}/${trimmed}`;
  const parts: string[] = [];
  for (const part of asked.split("/")) {
    if (part === "" || part === ".") {
      continue;
    }
    if (part === "..") {
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  const path = parts.join("/");
  return path.startsWith(`${NOTES_HOME}/`) ? path : null;
}
