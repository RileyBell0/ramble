/** `edit`: a string in a file replaced by another, as opencode v2.4.3's. */

import { isUtf8 } from "node:buffer";
import { readFileSync } from "node:fs";
import { type Answer, type Args, Refused } from "./call.ts";
import { matchView, missHint, occurrences } from "./matching.ts";
import { Paths, type Place, statOf } from "./paths.ts";
import { asNote, writeKeepingBom } from "./write.ts";

export function edit(args: Args, place: Place): Answer {
  const asked = String(args["path"]);
  const oldString = String(args["oldString"]);
  const newString = String(args["newString"]);
  const all = args["replaceAll"] === true;
  if (oldString === newString) {
    throw new Refused("No changes to apply: oldString and newString are identical.");
  }
  if (oldString === "") {
    throw new Refused("oldString must not be empty. Use write to create or overwrite a file.");
  }
  const paths = new Paths(place);
  const target = paths.of(asked);
  const found = statOf(target);
  if (found === undefined) {
    throw new Refused(`File not found: ${asked}`);
  }
  if (found.isDirectory()) {
    throw new Refused(`Path is a directory, not a file: ${asked}`);
  }
  if (!found.isFile()) {
    // (never opened: reading a pipe would wait for ever)
    throw new Refused(`Unable to edit ${asked}`);
  }
  const bytes = readFileSync(target);
  if (!isUtf8(bytes)) {
    throw new Refused(
      `Unable to edit ${asked}: file is not valid UTF-8. It was left unchanged because rewriting it as text would replace every byte that is not UTF-8 with U+FFFD; change it with a tool that preserves its bytes, or convert it to UTF-8 first`,
    );
  }
  const { text: source, bom } = textOfBytes(bytes);
  // (strings that differ only in `\r` change the line endings themselves, on the exact bytes)
  const endingsOnly = oldString.replaceAll("\r", "") === newString.replaceAll("\r", "");
  const { matches, replace } = endingsOnly
    ? { matches: occurrences(source, oldString), replace: () => newString }
    : matchView(source, oldString, newString);
  if (matches.length === 0) {
    const hint = missHint(source, oldString, newString);
    throw new Refused(
      `Could not find oldString in ${asked}. It must match exactly, including whitespace and indentation.${hint ? `\n\n${hint}` : ""}`,
    );
  }
  if (matches.length > 1 && !all) {
    throw new Refused(
      `Found ${matches.length} matches for oldString, but expected exactly one. Add more surrounding context to make oldString unique, or set replaceAll to true to replace every occurrence.`,
    );
  }
  const selected = all ? matches : matches.slice(0, 1);
  const replaced = [
    ...selected.flatMap((match, index) => [source.slice(selected[index - 1]?.end ?? 0, match.start), replace(match)]),
    source.slice(selected.at(-1)?.end ?? 0),
  ].join("");
  if (replaced === source) {
    throw new Refused(
      endingsOnly
        ? `No changes to apply: ${asked} already has those line endings.`
        : `No changes to apply: the edit leaves ${asked} unchanged. Line endings follow the file; to change them, write \\r explicitly in oldString or newString.`,
    );
  }
  try {
    writeKeepingBom(target, replaced, bom);
  } catch {
    throw new Refused(`Unable to edit ${asked}`);
  }
  return (
    asNote(target, paths.kept(target)) ?? {
      text: `Edited ${paths.resource(target)} (${matches.length} replacement${matches.length === 1 ? "" : "s"})`,
    }
  );
}

/** A file's text without its byte order marks, and whether it had one (opencode's `Bom.decodeBytes`). */
function textOfBytes(bytes: Uint8Array): { text: string; bom: boolean } {
  const decoded = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  const text = decoded.replace(/^\uFEFF+/, "");
  return { text, bom: text.length !== decoded.length };
}
