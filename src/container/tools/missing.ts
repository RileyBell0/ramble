/** What `read` says of a file that is not there: the names near it, as opencode's. */

import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative } from "node:path";
import { below, type Paths, statOf } from "./paths.ts";

/** A file name as opencode compares look-alikes: NFC, its no-break spaces as spaces, its curly apostrophes straight. */
const canonical = (name: string): string =>
  name
    .normalize("NFC")
    .replace(/[\u00A0\u202F]/g, " ")
    .replace(/[‘’]/g, "'");

/** The one file beside a missing one whose name differs from it only in look-alikes, or undefined. */
export function alternateOf(target: string): string | undefined {
  const folder = dirname(target);
  const wanted = canonical(basename(target));
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return undefined;
  }
  const matches = names.filter((name) => canonical(name) === wanted && statOf(join(folder, name))?.isFile());
  return matches.length === 1 && matches[0] !== undefined ? join(folder, matches[0]) : undefined;
}

/** A folder's names, or whether it is missing or cannot be listed. */
function namesIn(folder: string): string[] | "missing" | "unknown" {
  try {
    return readdirSync(folder);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unknown"; // cast: a file system error
  }
}

const didYouMean = (suggestions: readonly string[]): string[] =>
  suggestions.length === 0 ? [] : [`Did you mean one of these?\n${suggestions.slice(0, 3).join("\n")}`];

/** opencode's answer for a file that is not there: the names near it, the folder it was meant in, or the first missing. */
export function missing(asked: string, target: string, paths: Paths): string {
  const moved = rerooted(asked, target, paths);
  const folder = dirname(target);
  const found = namesIn(folder);
  if (found === "missing") {
    let child = folder;
    let parent = dirname(folder);
    while (parent !== child) {
      const names = namesIn(parent);
      if (names === "unknown") {
        break;
      }
      if (names !== "missing") {
        const near = similar(names, basename(child)).map((one) => join(paths.shown(parent), one));
        return [
          `File not found: ${asked}`,
          `The folder ${paths.shown(child)} does not exist. The nearest folder that does is ${paths.shown(parent)}.`,
          ...didYouMean([...moved, ...near]),
        ].join("\n\n");
      }
      child = parent;
      parent = dirname(parent);
    }
    return [`File not found: ${asked}`, ...didYouMean(moved)].join("\n\n");
  }
  const near = found === "unknown" ? [] : similar(found, basename(asked)).map((one) => join(dirname(asked), one));
  return [`File not found: ${asked}`, ...didYouMean([...moved, ...near])].join("\n\n");
}

/** A path written from the working folder's parent, as it would be in the working folder, where that one is there. */
function rerooted(asked: string, target: string, paths: Paths): string[] {
  const root = paths.root;
  if (below(root, target) !== null || below(dirname(root), target) === null) {
    return [];
  }
  const moved = join(root, relative(dirname(root), target));
  if (!existsSync(moved)) {
    return [];
  }
  return [isAbsolute(asked) || asked.startsWith("~/") ? moved : paths.resource(moved)];
}

/**
 * A folder's names ranked against a missing one (opencode's): the same name in another case, then the same stem with
 * another extension, then one holding the other, then a typo in the stem; three at most.
 */
function similar(names: readonly string[], requested: string): string[] {
  const name = requested.toLowerCase();
  const wanted = stem(name);
  const typos = wanted.length < 3 ? 0 : wanted.length < 5 ? 1 : 2;
  const tier = (candidate: string): number | undefined => {
    if (candidate === name) {
      return 1;
    }
    // (names that differ only in look-alikes are what the read itself recovers or leaves)
    if (canonical(candidate) === canonical(name)) {
      return undefined;
    }
    const found = stem(candidate);
    if (found === wanted) {
      return 2;
    }
    if (
      Math.min(found.length, wanted.length) >= 3 &&
      (candidate.includes(name) || name.includes(candidate) || found.includes(wanted) || wanted.includes(found))
    ) {
      return 3;
    }
    if (typos > 0 && Math.abs(found.length - wanted.length) <= typos && editDistance(found, wanted) <= typos) {
      return 4;
    }
    return undefined;
  };
  return names
    .filter((entry) => entry !== requested)
    .flatMap((entry) => {
      const rank = tier(entry.toLowerCase());
      return rank === undefined ? [] : [{ entry, rank, distance: editDistance(entry.toLowerCase(), name) }];
    })
    .sort((a, b) => a.rank - b.rank || a.distance - b.distance || a.entry.localeCompare(b.entry))
    .slice(0, 3)
    .map((match) => match.entry);
}

const stem = (name: string): string => name.slice(0, name.length - extname(name).length) || name;

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}
