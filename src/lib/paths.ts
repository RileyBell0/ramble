/**
 * Plain path helpers: where a path really is, through any link (`realOf`, `isInside`, `notOwnFile`), the one set of
 * checks every tool uses to keep its writes out of a folder it may only read. Those compare real places, never
 * `resolve()`d strings, which a link into the folder would get past.
 */
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

/** `path`'s real place: its nearest existing folder above it (or itself) through every link, then the rest as given. */
function realOf(path: string): string {
  const at = resolve(path);
  if (existsSync(at)) {
    return realpathSync(at);
  }
  const up = dirname(at);
  return up === at ? at : join(realOf(up), basename(at));
}

/** Whether `path` is `folder` or inside it, by their real places. */
export function isInside(path: string, folder: string): boolean {
  const [p, f] = [realOf(path), realOf(folder)];
  // the root of a volume ("/") already ends in its separator: everything is inside it, not only what starts "//"
  return p === f || p.startsWith(f.endsWith("/") ? f : `${f}/`);
}

/** The first of `folders` that `path` is, or is inside, by real places (as `isInside`); null when none is. */
export function insideOneOf(path: string, folders: readonly string[]): string | null {
  return folders.find((folder) => isInside(path, folder)) ?? null;
}

/**
 * Why a file can't be written as a file of its own: a link, a folder, or a file with another name (a hard link); null if
 * it can, or if nothing is there. (A folder is named as one: its own count of names, two or more, would read as a hard
 * link.)
 */
export function notOwnFile(path: string): string | null {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat === undefined) {
    return null;
  }
  if (stat.isSymbolicLink()) {
    return `${path} is a link`;
  }
  if (stat.isDirectory()) {
    return `${path} is a folder`;
  }
  if (stat.nlink > 1) {
    return `${path} has ${stat.nlink} names (a hard link)`;
  }
  return null;
}

/** The folder the thinker and the speaker share: its name, kept in `shared-folder.ts` alone. */
export { SHARED, SHARED_HOME } from "./shared-folder.ts";
