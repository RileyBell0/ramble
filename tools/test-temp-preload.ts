/**
 * One temp root for a test process, removed when it ends (bunfig.toml's `[test] preload`).
 *
 * The tests make their folders under `os.tmpdir()` and leave them, which over many runs would fill the disk. So the
 * process's temp folder is pointed at a root of its own (`TMPDIR`, which `os.tmpdir()` reads at each call and child
 * processes inherit), and the root goes when the process exits: passed, failed, or stopped by SIGINT/SIGTERM.
 * A root left by a run killed outright (SIGKILL, a crash) is swept by the next run once older than a day.
 */
import { afterAll } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Every root this preload makes starts so, and only such entries are ever swept. */
const PREFIX = "harness-test-root-";
const PATTERN = /^harness-test-root-(\d+)-[A-Za-z0-9]{6}$/;

/** True while a process with this id is running. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

/** Roots of ours older than the threshold whose process has gone, removed. */
function sweep(base: string): void {
  const hours = Number(process.env.HARNESS_TEST_TEMP_STALE_HOURS ?? "24");
  const limit = Date.now() - (Number.isFinite(hours) ? hours : 24) * 3_600_000;
  let names: string[];
  try {
    names = readdirSync(base);
  } catch {
    return;
  }
  for (const name of names) {
    const m = PATTERN.exec(name);
    if (m === null || Number(m[1]) === process.pid || alive(Number(m[1]))) {
      continue;
    }
    const path = join(base, name);
    try {
      if (statSync(path).mtimeMs < limit) {
        rmSync(path, { recursive: true, force: true });
      }
    } catch {
      // gone already, or another run is sweeping it
    }
  }
}

/** Spawn options with the environment as it is now when they name none. */
function withEnv(options: unknown): object {
  if (typeof options !== "object" || options === null) {
    return { env: process.env };
  }
  return "env" in options && options.env !== undefined ? options : { ...options, env: process.env };
}

/**
 * Bun.spawn's arguments, `(cmd, options?)` or `(options)`, given the environment as it is now: without `env` Bun passes
 * the environment as it was when the process started, so a child would miss the TMPDIR set below.
 */
function spawnArgs(args: unknown[]): unknown[] {
  const [first, second] = args;
  return Array.isArray(first) ? [first, withEnv(second)] : [withEnv(first)];
}

// run by hand it is no command: it says so, rather than fail on bun test's hooks or act unasked
if (import.meta.main) {
  console.log("a preload for `bun test` (bunfig.toml's [test] preload), not a command: run `bun test`");
  process.exit(0);
}

if (process.env.HARNESS_TEST_TEMP_ROOT === undefined) {
  const base = tmpdir();
  sweep(base);
  const root = mkdtempSync(join(base, `${PREFIX}${process.pid}-`));
  process.env.HARNESS_TEST_TEMP_ROOT = root;
  process.env.TMPDIR = root;
  const { spawn, spawnSync } = Bun;
  Bun.spawn = ((...args: unknown[]) => Reflect.apply(spawn, Bun, spawnArgs(args))) as typeof Bun.spawn; // cast: the same overloads, arguments passed through
  Bun.spawnSync = ((...args: unknown[]) => Reflect.apply(spawnSync, Bun, spawnArgs(args))) as typeof Bun.spawnSync; // cast: the same overloads, arguments passed through

  const remove = () => rmSync(root, { recursive: true, force: true });
  // bun test ends its process without an "exit" event (1.4.4), so the run's last hook removes the root; "exit" stays
  // for anything else that loads this file
  afterAll(remove, 120_000); // a long limit of its own: removing a whole run's temp folders is slow on a busy machine
  process.on("exit", remove);
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ] as const) {
    process.on(signal, () => {
      remove();
      process.exit(code);
    });
  }
}
