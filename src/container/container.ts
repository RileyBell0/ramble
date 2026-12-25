/**
 * The containers: each side (the thinker, the speaker) works in one of its own, where its ordinary tools run
 * (`tools/`) and its notes are written. One per side per run, named by the run's folder, made once and kept across
 * crashes and carry-ons, since the thinker installs things in it. This file sets one up; `connection.ts` talks to it.
 */

import { createHash } from "node:crypto";
import { closeSync, openSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type { Config } from "../config.ts";
import type { Tools } from "../shared/tool-run.ts";
import type { WriteNote } from "../shared/tools/note.ts";
import { CHILD, connect, notesOver, TOOLS_AT, toolsOver } from "./connection.ts";
import { docker, IMAGE, noDockerCommand, said } from "./docker.ts";

type Side = "thinker" | "speaker";

/** A container, running. */
export type Container = Readonly<{
  /** Its name in Docker, and the side's home inside it, where it works. */
  name: string;
  home: string;
  /** One ordinary tool call run in it: what the tool answered, as it came. Rejects only where ours failed. */
  run: Tools;
  /** A note's text written at `path` (`~/notes/...`) and read back. */
  write: WriteNote;
  /** Our connection to it let go; the container itself stays, until its chat is deleted (`removeContainers`). */
  close: () => Promise<void>;
}>;

/** What a side's container is made for: the run, the folders of this machine it is given, and the run's time zone. */
type Place = Readonly<{ run: string; folders: readonly string[]; timeZone: string }>;

/** The chat's two files in a side's home, which it may read and not write. */
const CHAT_FILES = ["chat", "internal_chat"] as const;

/** The file in `sandbox-tools/<side>/` keeping the call that ended the side's child (`toolsOver`). */
const ENDED_ITS_CHILD = "ended-its-child.json";

/**
 * The run's containers: the thinker's, given the config's folders, and the speaker's, where there is one, given none.
 * Where one cannot be opened, the other is closed again.
 */
export async function openContainers(
  run: string,
  { folder, folders, timeZone, withSpeaker }: Pick<Config, "folder" | "folders" | "timeZone" | "withSpeaker">,
): Promise<Readonly<{ thinker: Container; speaker: Container | null; close(): Promise<void> }>> {
  const [thinker, speaker] = await Promise.allSettled([
    containerFor("thinker", { run, folders: [folder, ...folders], timeZone }),
    withSpeaker ? containerFor("speaker", { run, folders: [], timeZone }) : null,
  ]);
  if (thinker.status === "rejected" || speaker.status === "rejected") {
    await Promise.all([thinker, speaker].map((one) => (one.status === "fulfilled" ? one.value?.close() : null)));
    throw [thinker, speaker].find((one) => one.status === "rejected")?.reason;
  }
  return {
    thinker: thinker.value,
    speaker: speaker.value,
    close: async () => {
      await Promise.all([thinker.value.close(), speaker.value?.close()]);
    },
  };
}

/**
 * A run's containers removed, as its chat is deleted: running or not, one not there no fault. Gives what was removed,
 * and why one could not be. Those `remade` kept beside are left for a person to remove.
 */
export async function removeContainers(run: string): Promise<{ removed: string[]; failed: string | null }> {
  const removed: string[] = [];
  for (const side of ["thinker", "speaker"] as const) {
    const name = containerName(side, run);
    try {
      await docker(["rm", "--force", name]);
      removed.push(name);
      // (and the image it was made from, where that was a copy of another run's: nothing else uses it)
      await docker(["rmi", copiedAs(name)]).catch(() => null);
    } catch (error) {
      if (!/no such container/i.test(said(error))) {
        return { removed, failed: noDockerCommand(error) ? "no docker command was found" : said(error) };
      }
    }
  }
  return { removed, failed: null };
}

// -- setting one up --------------------------------------------------------------------------------------------------

/**
 * The side's container for this run: made where there is none; one found is used as it is, or, where it does not mount
 * what is asked now (a folder added to the chat, say), remade with what it holds.
 */
async function containerFor(side: Side, place: Place): Promise<Container> {
  const name = containerName(side, place.run);
  const home = homeIn(side);
  const tools = resolve(join(place.run, "sandbox-tools", side));
  const mounts = mountsOf(side, place, tools);
  await makeMounted(side, place.run);
  await bundleInto(tools);

  const create = (image: string) => made(side, place, mounts, image);

  const found = await docker(["inspect", "--format", "{{json .Mounts}}", name]).catch(() => null);
  const isNew = found === null || !sameMounts(found, mounts);
  if (found === null) {
    await create(IMAGE);
  } else if (isNew) {
    await remade(name, create);
  }
  // (starting one already running does nothing)
  await docker(["start", name]);

  const connection = connect({ side, name, home, user: await asUser(side, name, isNew) });
  return {
    name,
    home,
    run: toolsOver(connection, join(tools, ENDED_ITS_CHILD)),
    write: notesOver(connection, side),
    close: connection.close,
  };
}

/** A side's container made from an image, not started. */
function made(side: Side, { run, timeZone }: Place, mounts: readonly Mount[], image: string): Promise<string> {
  const home = homeIn(side);
  return docker([
    ...["create", "--name", containerName(side, run), "--pull", "never", "--label", `harness.side=${side}`, "--init"],
    // (the run's own time zone, so a file's time and `date` say the chat's times)
    ...["--env", `TZ=${timeZone}`, "--env", `HOME=${home}`, "--workdir", home],
    ...mounts.flatMap(({ from, at, readOnly }) => [
      "--mount",
      `type=bind,source=${from},target=${at}${readOnly ? ",readonly" : ""}`,
    ]),
    ...[image, "sh", "-c", startsAs(side)],
  ]);
}

const copiedAs = (name: string): string => `${name}-copied:first`;

/**
 * A run's containers made from another run's, with all they hold but what is mounted (what was installed, each home).
 * The other run's are only read. Gives the sides it had none of.
 */
export async function copyContainers(
  from: string,
  run: string,
  { folder, folders, timeZone }: Pick<Config, "folder" | "folders" | "timeZone">,
): Promise<Side[]> {
  const without: Side[] = [];
  for (const side of ["thinker", "speaker"] as const) {
    const had = containerName(side, from);
    const there = await docker(["container", "inspect", "--format", "{{.Id}}", had]).catch((error: unknown) => {
      if (/no such/i.test(said(error))) {
        return null;
      }
      throw error;
    });
    if (there === null) {
      without.push(side);
      continue;
    }
    const place = { run, folders: side === "thinker" ? [folder, ...folders] : [], timeZone };
    const tools = resolve(join(run, "sandbox-tools", side));
    await makeMounted(side, run);
    await mkdir(tools, { recursive: true });
    const image = copiedAs(containerName(side, run));
    await docker(["commit", had, image]);
    await made(side, place, mountsOf(side, place, tools), image);
  }
  return without;
}

export const containerName = (side: Side, run: string): string =>
  `harness-${side}-${createHash("sha256").update(resolve(run)).digest("hex").slice(0, 12)}`;

export const homeIn = (side: Side): string => `/home/${side}`;

/** A folder or file of this machine, and where it is in the container. */
type Mount = Readonly<{ from: string; at: string; readOnly: boolean }>;

/**
 * What a side's container mounts: the folders it is given, under `~/given` by their own names, so what came from outside
 * is told apart from the home's own (two of one name are refused by the config); its notes; the folder the two sides
 * share; the chat's two files; and the child's bundle. The shared folder and both chat files are there with no speaker
 * too, so one can be switched on later in the same container.
 */
function mountsOf(side: Side, { run, folders }: Place, tools: string): Mount[] {
  const home = homeIn(side);
  const mount = (from: string, at: string, readOnly = false): Mount => ({ from: resolve(from), at, readOnly });
  return [
    ...folders.map((folder) => mount(folder, `${home}/given/${basename(resolve(folder))}`)),
    mount(join(run, side, "notes"), `${home}/notes`),
    mount(join(run, "collab"), `${home}/collab`),
    ...CHAT_FILES.map((file) => mount(join(run, side, file), `${home}/${file}`, true)),
    mount(tools, TOOLS_AT, true),
  ];
}

/** Whether a container found mounts just what is asked now (`found`: `docker inspect`'s `.Mounts`, as JSON). */
function sameMounts(found: string, asked: readonly Mount[]): boolean {
  const has = JSON.parse(found) as { Source: string; Destination: string }[]; // cast: Docker's own inspect output
  const keys = new Set(has.map((one) => `${one.Source}\n${one.Destination}`));
  return has.length === asked.length && asked.every((one) => keys.has(`${one.from}\n${one.at}`));
}

/** What a container mounts of the run's own folder, made where it is not there yet; a chat file there is left as it is. */
async function makeMounted(side: Side, run: string): Promise<void> {
  await mkdir(join(run, side, "notes"), { recursive: true });
  await mkdir(join(run, "collab"), { recursive: true });
  for (const file of CHAT_FILES) {
    closeSync(openSync(join(run, side, file), "a"));
  }
}

/** The child bundled for the container, afresh at each start. */
async function bundleInto(folder: string): Promise<void> {
  await mkdir(folder, { recursive: true });
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "child.ts")],
    target: "bun",
    outdir: folder,
    naming: CHILD,
  });
  if (!built.success) {
    throw new Error(`the container's tools could not be bundled: ${built.logs.map(String).join("; ")}`);
  }
}

/**
 * A container remade with what it holds, since Docker mounts a folder only as a container is made: its whole state kept
 * as an image (what was installed, the side's home; the mounted folders are on this machine), itself kept beside under
 * another name, stopped, for a person to remove, and one of the same name made from that image.
 */
async function remade(name: string, create: (image: string) => Promise<string>): Promise<void> {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const image = `${name}-kept:${stamp}`;
  await docker(["stop", "--time", "2", name]);
  await docker(["commit", name, image]);
  await docker(["rename", name, `${name}-before-${stamp}`]);
  await create(image);
}

/**
 * What a container runs as it starts, as root: the side's own user made, with `/home/<side>` its home and `sudo` without
 * a password, and then nothing. It behaves as any Linux machine does: a model working as root may take its home for
 * `/root` and write there what it means to share. The user has the number of whoever runs the harness, so what it writes
 * in a mounted folder is theirs there too (`-o`: the image may have that number already). The mounts make the home before
 * this runs, so it is handed over here, with the usual dotfiles and a `documents` folder.
 */
function startsAs(side: Side): string {
  const home = homeIn(side);
  const uid = process.getuid?.() ?? 1000;
  return [
    `id -u ${side} >/dev/null 2>&1 || useradd -o -u ${uid} -d ${home} -s /bin/bash ${side}`,
    `mkdir -p ${home}/documents && cp -rn /etc/skel/. ${home}/ 2>/dev/null; chown ${side}: ${home} ${home}/.[!.]* ${home}/documents 2>/dev/null`,
    `echo '${side} ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/${side} && chmod 440 /etc/sudoers.d/${side}`,
    "exec sleep infinity",
  ].join("; ");
}

/**
 * `docker exec`'s options for working as the side's own user, waited for in a container made just now (`isNew`), which
 * makes it as it starts. A container found without that user is worked in as root.
 */
async function asUser(side: Side, name: string, isNew: boolean): Promise<string[]> {
  for (let tries = 0; ; tries += 1) {
    const there = await docker(["exec", name, "id", "-u", side]).then(
      () => true,
      () => false,
    );
    if (there) {
      return ["--user", side, "--env", `USER=${side}`, "--env", `LOGNAME=${side}`];
    }
    if (!isNew || tries >= 50) {
      return [];
    }
    await new Promise((done) => setTimeout(done, 200));
  }
}
