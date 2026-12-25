/** `shell`: a command run with bash, as opencode v2.4.3's `shell`, its `shell/result` and its output's tail. */

import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readSync, realpathSync, rmSync } from "node:fs";
import { constants as system, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Answer, type Args, given, numberOr, OUTPUT_BYTES, Refused } from "./call.ts";
import { homed, type Place, statOf } from "./paths.ts";
import { utf8Tail } from "./text.ts";

const OUTPUT_LINES = 2000;
const SHELL_TIMEOUT_MS = 120_000;
/**
 * The longest a command's timeout is held to (a timer of 2^31 ms or more fires at once in Bun), with room for the
 * call's deadline past it (`../connection.ts`).
 */
const SHELL_MOST_MS = 2 ** 31 - 1 - 120_000;
/** Where each command's whole output is written, a folder of the container's own (opencode keeps it in its data folder). */
const SHELL_OUTPUT = join(tmpdir(), "shell");

/** Every running command's process group, so the child can stop them all as it ends. */
const running = new Set<number>();
let commands = 0;

/**
 * A command run with bash in its own process group, stdin closed, its output and errors written together to a file as
 * they come; at its timeout the whole group is killed (opencode moves it to the background instead). Always a result:
 * the output's last 2,000 lines or 50 KB (the whole file named where it is cut), then how it ended where that was not 0.
 */
export async function shell(args: Args, place: Place): Promise<Answer> {
  const command = String(args["command"]);
  const timeout = shellTimeout(args);
  const root = realpathSync(place.root);
  const cwd = given(args["workdir"]) ? resolve(root, homed(String(args["workdir"]), place.home)) : root;
  // (opencode's own "Working directory does not exist" is wrapped before the model sees it: only this is said)
  if (!statOf(cwd)?.isDirectory()) {
    throw new Refused(`Unable to execute command: ${command}`);
  }
  mkdirSync(SHELL_OUTPUT, { recursive: true });
  commands += 1;
  const file = join(SHELL_OUTPUT, `sh_${Date.now()}_${commands}.out`);
  const out = openSync(file, "w");
  let child: ReturnType<typeof spawn>;
  try {
    child = spawn("bash", ["-c", command], { cwd, detached: true, stdio: ["ignore", out, out] });
  } finally {
    closeSync(out);
  }
  const group = child.pid;
  if (group !== undefined) {
    running.add(group);
  }
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killGroup(group);
  }, timeout);
  const ended = await new Promise<{ code: number | null; signal: NodeJS.Signals | null } | "failed">((done) => {
    child.on("error", () => done("failed"));
    child.on("exit", (code, signal) => done({ code, signal }));
  });
  clearTimeout(timer);
  // (what it left running in the background ends with it)
  killGroup(group);
  if (group !== undefined) {
    running.delete(group);
  }
  if (ended === "failed") {
    rmSync(file, { force: true });
    throw new Refused(`Unable to execute command: ${command}`);
  }
  const capture = tailOf(file);
  if (!capture.truncated) {
    rmSync(file, { force: true });
  }
  const exit =
    ended.code !== null
      ? String(ended.code)
      : ended.signal !== null && system.signals[ended.signal] !== undefined
        ? `${128 + system.signals[ended.signal]} (${ended.signal})`
        : "unknown";
  const notice = timedOut
    ? `Command timed out after ${timeout / 1000} seconds. If it needs longer and isn't waiting for input, rerun with a larger timeout.\nExit code: ${exit}`
    : ended.signal !== null || (ended.code !== null && ended.code !== 0)
      ? `Exit code: ${exit}`
      : undefined;
  // (opencode gives the output and the notice as two texts; here one, a blank line between)
  return { text: notice === undefined ? capture.output : `${capture.output.replace(/\n$/, "")}\n\n${notice}` };
}

/** A command's timeout in ms: as asked (none: two minutes), held under 2^31 (`SHELL_MOST_MS`). */
export function shellTimeout(args: Args): number {
  return Math.min(numberOr(args["timeout"], SHELL_TIMEOUT_MS), SHELL_MOST_MS);
}

/**
 * A command's output as opencode keeps it from its file: whole where it fits; else its last 50 KB, then its last 2,000
 * lines, a line cut at the start of the window dropped, and a note naming the lines shown and the file; a single line
 * longer than the window, its end with its size.
 */
function tailOf(file: string): { output: string; truncated: boolean } {
  let size = 0;
  let newlines = 0;
  // (where the last two lines start)
  let starts: [number, number] = [0, 0];
  const fd = openSync(file, "r");
  try {
    const chunk = Buffer.alloc(1 << 16);
    for (let n = readSync(fd, chunk, 0, chunk.length, 0); n > 0; n = readSync(fd, chunk, 0, chunk.length, size)) {
      for (let k = chunk.indexOf(10); k !== -1 && k < n; k = chunk.indexOf(10, k + 1)) {
        newlines++;
        starts = [starts[1], size + k + 1];
      }
      size += n;
    }
    const start = Math.max(0, size - OUTPUT_BYTES);
    const before = Math.max(0, start - 1);
    const window = Buffer.alloc(size - before);
    readSync(fd, window, 0, window.length, before);
    const page = utf8Tail(window, size - start);
    const partial = start > 0 && window[0] !== 10;
    const endsWithNewline = page.endsWith("\n");
    const lines = page.split("\n");
    if (endsWithNewline) {
      lines.pop();
    }
    const total = newlines + (endsWithNewline ? 0 : 1);
    const suffix = `full output saved to ${file}]`;
    if (partial && lines.length === 1) {
      const lineStart = endsWithNewline ? starts[0] : starts[1];
      const end = size - (endsWithNewline ? 1 : 0);
      const line = lines[0] ?? "";
      return {
        output: `${line}\n\n[showing the last ${shellSize(Buffer.byteLength(line))} of line ${total} (${shellSize(end - lineStart)}); ${suffix}`,
        truncated: true,
      };
    }
    if (start > 0 || lines.length > OUTPUT_LINES) {
      const kept = lines.slice(-Math.min(OUTPUT_LINES, lines.length - (partial ? 1 : 0)));
      return {
        output: `${kept.join("\n")}\n\n[showing lines ${total - kept.length + 1}-${total} of ${total}; ${suffix}`,
        truncated: true,
      };
    }
    return { output: page || "(no output)", truncated: false };
  } finally {
    closeSync(fd);
  }
}

/** A size as opencode's shell says it. */
function shellSize(bytes: number): string {
  const kb = bytes / 1024;
  return kb > 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.round(kb)} KB`;
}

function killGroup(group: number | undefined): void {
  if (group === undefined) {
    return;
  }
  try {
    process.kill(-group, "SIGKILL");
  } catch {
    // (the group has gone already)
  }
}

/** Every running command stopped, as the child ends. */
export function stopAll(): void {
  for (const group of running) {
    killGroup(group);
  }
  running.clear();
}
