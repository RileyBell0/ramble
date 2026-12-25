/** A note written under `~/notes`, for the `note` tool. */

import { closeSync, constants, fstatSync, ftruncateSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Refused } from "./call.ts";
import { below, Paths, type Place, real } from "./paths.ts";

/** A note's write: its text as read back (`kept`), the refusal (`said`), or `outside` where it leaves `~/notes`. */
export type NoteAnswer = Readonly<{ kept: string }> | Readonly<{ said: string }> | Readonly<{ outside: true }>;

/**
 * A note written to `path` (`~/notes/...`, checked already by `shared/tools/note.ts`), its folders made as needed, and
 * read back; a write the file system refuses in its own words. Its folders' links followed, it must stay in `~/notes`
 * (`outside` where it does not); its own name is never followed: a link, a pipe, a device or a socket there is refused
 * before anything is written (writing to a pipe would wait for ever).
 */
export function note(path: string, content: string, place: Place): NoteAnswer {
  const paths = new Paths(place);
  const file = join(paths.of(dirname(path)), basename(path));
  if (!below(real(join(paths.home, "notes")), file)) {
    return { outside: true };
  }
  try {
    mkdirSync(dirname(file), { recursive: true });
    const out = openPlain(file, path, constants.O_WRONLY | constants.O_CREAT);
    try {
      ftruncateSync(out, 0);
      writeSync(out, content);
    } finally {
      closeSync(out);
    }
    const back = openPlain(file, path, constants.O_RDONLY);
    try {
      return { kept: readFileSync(back, "utf8") };
    } finally {
      closeSync(back);
    }
  } catch (error) {
    throw error instanceof Refused ? error : new Refused(said(error));
  }
}

/** A note's file opened without following a link or waiting on a pipe, refused where it is no plain file. */
function openPlain(file: string, path: string, flags: number): number {
  let fd: number;
  try {
    fd = openSync(file, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o666);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code; // cast: a file system error carries its code
    // (a link under `O_NOFOLLOW`: ELOOP on Linux and macOS; a pipe with no reader opened to write: ENXIO)
    if (code === "ELOOP") {
      throw new Refused(`${path} is a link: a note is a plain file`);
    }
    if (code === "ENXIO") {
      throw new Refused(`${path} is not a regular file (a pipe, a device or a socket)`);
    }
    throw error;
  }
  if (!fstatSync(fd).isFile()) {
    closeSync(fd);
    throw new Refused(`${path} is not a regular file (a pipe, a device or a socket)`);
  }
  return fd;
}

const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));
