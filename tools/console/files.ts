/**
 * The files a side has in its container, for looking at: nothing here changes one, or starts a container that is
 * stopped. A running container is read inside it, as root, so that the whole of it can be seen. Of one stopped, only
 * what it mounts from this machine is read, here on this machine.
 */

import { type Dirent, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { containerName, homeIn } from "../../src/container/container.ts";
import { isInside } from "../../src/lib/paths.ts";
import { Refused, type Runs } from "./runs.ts";
import type { FileRow, FileShown, Folder, Side } from "./types.ts";

/** The most of a file that is shown. */
const MOST = 512 * 1024;

type Mount = { at: string; from: string };

export function createFiles(runs: Runs) {
  const sideOf = (side: string): Side => {
    if (side !== "thinker" && side !== "speaker") {
      throw new Refused("the files are the thinker's or the speaker's");
    }
    return side;
  };

  async function containerOf(id: string, side: Side) {
    const name = containerName(side, runs.folderOf(id));
    const ran = await docker(["inspect", "--format", "{{json .State.Running}} {{json .Mounts}}", name]);
    if (ran.code !== 0) {
      if (/no such/i.test(ran.err)) {
        return { name, state: "gone" as const, mounts: [] };
      }
      throw new Refused(ran.err || "Docker did not answer");
    }
    const said = text(ran.out);
    const mounts = JSON.parse(said.slice(said.indexOf(" "))) as { Source: string; Destination: string }[]; // cast: Docker's own form
    return {
      name,
      state: said.startsWith("true") ? ("running" as const) : ("stopped" as const),
      mounts: mounts.map((one): Mount => ({ at: one.Destination, from: one.Source })),
    };
  }

  return {
    /** a folder's files, the folders first (no path: the side's home) */
    async folder(id: string, asked: string, path: string): Promise<Folder> {
      const side = sideOf(asked);
      const { name, state, mounts } = await containerOf(id, side);
      const home = homeIn(side);
      const at = plain(path || home);
      const files =
        state === "gone" ? [] : state === "running" ? await listedIn(name, at, mounts) : listedHere(at, mounts);
      const byName = (a: FileRow, b: FileRow): number =>
        Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name);
      return { state, home, mounts, files: files.toSorted(byName) };
    },

    async file(id: string, asked: string, path: string): Promise<FileShown> {
      const { name, state, mounts } = await containerOf(id, sideOf(asked));
      const at = plain(path);
      if (state === "running") {
        const stat = await docker(["exec", "--user", "0", name, "stat", "-L", "--printf", "%s %Y %F", "--", at]);
        const [size = 0, changed = 0] = text(stat.out).split(" ").map(Number);
        // (a pipe or a device would never end)
        if (stat.code !== 0 || !/regular/.test(text(stat.out))) {
          throw new Refused(stat.err || `${at} is not a file that can be read`);
        }
        const read = await docker(["exec", "--user", "0", name, "head", "-c", String(MOST), "--", at]);
        return { path: at, size, changed, ...asText(read.out, size) };
      }
      const here = onThisMachine(at, mounts);
      if (here === null || !statSync(here).isFile()) {
        throw new Refused(`${at} is in the container itself, which is not running, so it cannot be read`);
      }
      const { size, mtimeMs } = statSync(here);
      return { path: at, size, changed: mtimeMs / 1000, ...asText(readFileSync(here).subarray(0, MOST), size) };
    },
  };
}

const plain = (path: string): string => {
  if (!path.startsWith("/") || path.includes("\0")) {
    throw new Refused(`${path} is not a whole path in the container`);
  }
  return posix.normalize(path).replace(/(.)\/$/, "$1");
};

/** The mount a path is in, or is: the deepest of them. */
const mountOf = (path: string, mounts: Mount[]): Mount | undefined =>
  mounts.filter(({ at }) => path === at || path.startsWith(`${at}/`)).toSorted((a, b) => b.at.length - a.at.length)[0];

async function listedIn(name: string, at: string, mounts: Mount[]): Promise<FileRow[]> {
  const each = ["%Y", "%s", "%T@", "%f"].map((one) => `${one}\\0`).join("");
  const found = ["find", "-H", at, "-mindepth", "1", "-maxdepth", "1", "-printf", each];
  const { code, out, err } = await docker(["exec", "--user", "0", name, ...found]);
  if (code !== 0) {
    throw new Refused(err || `${at} could not be read`);
  }
  const fields = text(out).split("\0");
  return Array.from({ length: Math.floor(fields.length / 4) }, (_, n) => {
    const [kind, size, changed, file = ""] = fields.slice(4 * n, 4 * n + 4);
    const path = posix.join(at, file);
    const mounted = mountOf(path, mounts) !== undefined;
    return { name: file, path, folder: kind === "d", size: Number(size), changed: Number(changed), mounted };
  });
}

/** Where a path in the container is on this machine; null where it is the container's own, or a link out of the mount
 * (which leads somewhere else here than it does there). */
function onThisMachine(path: string, mounts: Mount[]): string | null {
  const mount = mountOf(path, mounts);
  if (mount === undefined) {
    return null;
  }
  try {
    const real = realpathSync(join(mount.from, path.slice(mount.at.length)));
    return isInside(real, realpathSync(mount.from)) ? real : null;
  } catch {
    return null;
  }
}

/** A folder of a container that is stopped: what is mounted there, and the folders on the way to it. */
function listedHere(at: string, mounts: Mount[]): FileRow[] {
  const rowOf = (name: string): FileRow => {
    const path = posix.join(at, name);
    const here = onThisMachine(path, mounts);
    const stat = here === null ? undefined : statSync(here);
    return {
      name,
      path,
      folder: stat?.isDirectory() ?? true,
      size: stat?.size ?? 0,
      changed: (stat?.mtimeMs ?? 0) / 1000,
      mounted: here !== null,
    };
  };
  const here = onThisMachine(at, mounts);
  if (here !== null) {
    // (a link that leads out of the folder is left out)
    return readdirSync(here, { withFileTypes: true })
      .filter((one: Dirent) => !one.isSymbolicLink() || onThisMachine(posix.join(at, one.name), mounts) !== null)
      .map((one) => rowOf(one.name));
  }
  const over = at === "/" ? "/" : `${at}/`;
  const next = mounts.flatMap((one) =>
    one.at.startsWith(over) ? [one.at.slice(over.length).split("/")[0] ?? ""] : [],
  );
  return [...new Set(next)].map(rowOf);
}

/** A file's start as text, or why it is not shown. */
function asText(bytes: Uint8Array, size: number): { text: string | null; why: string | null } {
  if (bytes.includes(0)) {
    return { text: null, why: "It is not text." };
  }
  return { text: text(bytes), why: size > bytes.length ? `Only its first ${MOST / 1024} KB are shown.` : null };
}

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

async function docker(args: string[]): Promise<{ code: number; out: Uint8Array; err: string }> {
  const ran = Bun.spawn(["docker", ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 15_000 });
  const [out, err, code] = await Promise.all([ran.stdout.bytes(), ran.stderr.text(), ran.exited]);
  return { code, out, err: err.trim() };
}
