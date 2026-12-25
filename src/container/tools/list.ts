/** `list`: a folder's files as a tree, as opencode v1.0.0's `ls` (v2 has none). */

import { join } from "node:path";
import { type Answer, type Args, Refused } from "./call.ts";
import { below, Paths, type Place, statOf } from "./paths.ts";
import { ripgrep } from "./ripgrep.ts";

const LIST_LIMIT = 100;
const LIST_LEFT_OUT: readonly string[] = [
  "node_modules/",
  "__pycache__/",
  ".git/",
  "dist/",
  "build/",
  "target/",
  "vendor/",
  "bin/",
  "obj/",
  ".idea/",
  ".vscode/",
  ".zig-cache/",
  "zig-out",
  ".coverage",
  "coverage/",
  "tmp/",
  "temp/",
  ".cache/",
  "cache/",
  "logs/",
  ".venv/",
  "venv/",
  "env/",
];

/**
 * The home's own folders, which a listing shows though nothing is in them. `list` is built on ripgrep's files, as
 * opencode's is, so a folder holding no file is not listed, and a thinker listing its home at a start would take its
 * notes and the shared folder, both empty then, to be absent. `documents` is made in the container as it starts
 * (`startsAs`, `container.ts`).
 */
const HOME_FOLDERS: readonly string[] = ["notes", "collab", "documents"];

export async function list(args: Args, place: Place): Promise<Answer> {
  const paths = new Paths(place);
  const target = paths.of(args["path"]);
  if (!statOf(target)?.isDirectory()) {
    throw new Refused(`No such file or directory: '${paths.shown(target)}'`);
  }
  const more = (args["ignore"] as readonly string[] | undefined) ?? []; // cast: checked against its schema
  const globs = [...LIST_LEFT_OUT.map((one) => `!${one}*`), ...more.map((one) => `!${one}`)];
  const ran = await ripgrep(
    ["--files", "--follow", "--hidden", "--glob=!.git/*", ...globs.map((one) => `--glob=${one}`)],
    target,
    LIST_LIMIT,
    (line) => line,
  );
  const files = ran === "timed out" ? [] : ran.rows;
  const named = HOME_FOLDERS.flatMap((name) => {
    const folder = join(place.home, name);
    const rel = statOf(folder)?.isDirectory() ? below(target, folder) : null;
    return rel === null || rel === "" ? [] : [rel];
  });
  return { text: `${paths.shown(target)}/\n${treeOf(files, named)}` };
}

/**
 * Files (paths from the listed folder) as a tree: each folder's subfolders, then its files, each sorted, two spaces a
 * level; `also`, folders shown whether or not a file is in them (`HOME_FOLDERS`).
 */
function treeOf(files: readonly string[], also: readonly string[] = []): string {
  const folderOf = (rel: string): string => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : ".");
  const lastName = (rel: string): string => rel.slice(rel.lastIndexOf("/") + 1);
  const folders = new Set<string>(["."]);
  const filesIn = new Map<string, string[]>();
  for (const file of files) {
    filesIn.set(folderOf(file), [...(filesIn.get(folderOf(file)) ?? []), lastName(file)]);
    const parts = file.split("/").slice(0, -1);
    parts.forEach((_, k) => {
      folders.add(parts.slice(0, k + 1).join("/"));
    });
  }
  for (const folder of also) {
    const parts = folder.split("/");
    parts.forEach((_, k) => {
      folders.add(parts.slice(0, k + 1).join("/"));
    });
  }
  const tree = (folder: string, depth: number): string => {
    const heading = depth > 0 ? `${"  ".repeat(depth)}${lastName(folder)}/\n` : "";
    const subfolders = [...folders].filter((one) => one !== "." && folderOf(one) === folder).sort();
    const inside = (filesIn.get(folder) ?? []).sort().map((file) => `${"  ".repeat(depth + 1)}${file}\n`);
    return heading + subfolders.map((one) => tree(one, depth + 1)).join("") + inside.join("");
  };
  return tree(".", 0);
}
