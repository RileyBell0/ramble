/** `write`: a file made or written over, as opencode v2.4.3's; and what `edit` shares with it. */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { type Answer, type Args, Refused } from "./call.ts";
import { at, NOTES, Paths, type Place, statOf } from "./paths.ts";
import { readUpTo } from "./text.ts";

const BOM = "\uFEFF";

export function write(args: Args, place: Place): Answer {
  const asked = String(args["path"]);
  const content = String(args["content"]);
  const paths = new Paths(place);
  const target = paths.of(asked);
  const found = statOf(target);
  // (a folder is opencode's refusal; a pipe or a device is never opened, since writing to one can wait for ever)
  if (found !== undefined && !found.isFile()) {
    throw new Refused(`Unable to write ${asked}`);
  }
  try {
    mkdirSync(dirname(target), { recursive: true });
    writeKeepingBom(target, content, found !== undefined && hasBom(target));
  } catch {
    throw new Refused(`Unable to write ${asked}`);
  }
  return (
    asNote(target, paths.kept(target)) ?? {
      text: `${found === undefined ? "Created" : "Wrote"} file successfully: ${paths.resource(target)}`,
    }
  );
}

/** Text written keeping a byte order mark where the file had one or the text brings one (opencode's). */
export function writeKeepingBom(target: string, content: string, had: boolean): void {
  const text = content.replace(/^\uFEFF+/, "");
  writeFileSync(target, had || text.length !== content.length ? BOM + text : text);
}

/** Whether a file there starts with a byte order mark. */
const hasBom = (target: string): boolean => {
  const first = readUpTo(target, 3);
  return first[0] === 0xef && first[1] === 0xbb && first[2] === 0xbf;
};

/** A write's or an edit's answer under `~/notes`: the note's text read back, the file brought. Null for any other. */
export function asNote(target: string, kept: string): Answer | null {
  if (!at(kept, NOTES)) {
    return null;
  }
  return { text: readFileSync(target).toString("utf8"), file: kept };
}
