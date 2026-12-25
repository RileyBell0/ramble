/** Where a path the model gives is in the container, and how a source and a result name it. */

import { realpathSync, type Stats, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { given } from "./call.ts";

/**
 * Where a call runs: the container's home (`~`, where the notes, the shared folder and the chats are) and the working
 * folder (where a relative path starts).
 */
export type Place = Readonly<{ home: string; root: string }>;

/** The home's named places: the notes, the shared folder, the chat's two files. */
export const NOTES = "~/notes";
const NAMED: readonly string[] = [NOTES, "~/collab", "~/chat", "~/internal_chat"];

/** Whether `path` is `named` or under it. */
export const at = (path: string, named: string): boolean => path === named || path.startsWith(`${named}/`);

/** `target` below `folder`, "" for the folder itself, or null where it is not in it. */
export function below(folder: string, target: string): string | null {
  const rel = relative(folder, target);
  return rel === ".." || rel.startsWith("../") || isAbsolute(rel) ? null : rel;
}

/** A path with its links followed, as far as it is there (a part not there yet as written). */
export function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const up = dirname(path);
    return up === path ? path : join(real(up), basename(path));
  }
}

/** A path as written with `~` taken as the home. */
export const homed = (path: string, home: string): string =>
  path === "~" ? home : path.startsWith("~/") ? `${home}${path.slice(1)}` : path;

/**
 * The tools' view of the container: its home and working folder by their real places, and where a path the model gave
 * is, how a source knows it, and how a result shows it.
 */
export class Paths {
  readonly home: string;
  readonly root: string;
  constructor(place: Place) {
    this.home = real(place.home);
    this.root = real(place.root);
  }

  /**
   * Where a path the model gave is, as the container's shell takes it, links followed: `~` the home, an absolute path as
   * it is, a relative one from the working folder. None given: the working folder.
   */
  of(path: unknown): string {
    if (!given(path)) {
      return this.root;
    }
    const opened = homed(String(path).trim(), this.home);
    return real(isAbsolute(opened) ? opened : join(this.root, opened));
  }

  /**
   * A path as a source knows it: in the working folder from it ("." the folder); in the home as `~/...`; anywhere else
   * whole. Where the working folder is the home itself, as it is in the containers, the home's rule is the one: a note
   * is `~/notes/...` wherever a call starts.
   */
  kept(target: string): string {
    const rel = this.root === this.home ? null : below(this.root, target);
    if (rel !== null) {
      return rel || ".";
    }
    const home = below(this.home, target);
    return home === null ? target : home === "" ? "~" : `~/${home}`;
  }

  /** Whether a path as a source knows it is in one of the home's named places. */
  private named(kept: string): boolean {
    return NAMED.some((one) => at(kept, one));
  }

  /**
   * A file a tool acts on as opencode names it (its `resource`): in the working folder from it, anywhere else whole;
   * the home's named places as `~/...`.
   */
  resource(target: string): string {
    const kept = this.kept(target);
    return below(this.root, target) !== null || this.named(kept) ? kept : target;
  }

  /** A path as list shows one: the home's named places as `~/...`, any other whole. */
  shown(target: string): string {
    const kept = this.kept(target);
    return this.named(kept) ? kept : target;
  }

  /** A path as grep and glob show one: anything in the home as `~/...`, any other whole. */
  found(target: string): string {
    const kept = this.kept(target);
    return kept.startsWith("~") ? kept : target;
  }
}

/** What a path is, following links, or undefined where it cannot be looked at. */
export function statOf(path: string): Stats | undefined {
  try {
    return statSync(path);
  } catch {
    return undefined;
  }
}
