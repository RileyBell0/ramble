/**
 * Fakes only: no test may open a connection.
 *
 * A file that sets `globalThis.fetch` without this guard is not covered: if it leaves `fetch` changed, it is not named.
 * The next file using this guard fails at its start saying an earlier file did it, and puts `fetch` right.
 */
import { afterAll, afterEach, beforeAll, beforeEach } from "bun:test";
import { STARTUP_FETCH } from "./startup-fetch.ts";

/** The test file that called `noNetwork`: the first file in the call's stack that is not this one. */
function callingFile(): string {
  const files = (new Error().stack ?? "")
    .split("\n")
    .map((frame) => /\(?((?:\/|[A-Za-z]:\\)[^():]+):\d+:\d+\)?\s*$/.exec(frame)?.[1])
    .filter((file): file is string => file !== undefined && file !== import.meta.path);
  return files[0] ?? "a test file";
}

/**
 * The guard: a test file calls it once at its top. Each test runs with a `fetch` that refuses, and the real one is put
 * back after it. `fetch` must be the process's own when the file's tests begin and when they end, checked at both and
 * put right where it is not, so the failure lands on the file at fault, whatever the order:
 * - At the end: a hook of the file's that put back the refusal (bun runs a file's afterEach hooks in the order declared,
 *   so one declared after these runs last) would leave it for every file run after, which would then fail far from the
 *   cause, and only where the file order put a network-using file later. The file is named.
 * - At the start: a `fetch` left changed by something earlier that does not use this guard would otherwise be saved
 *   and put back by this file's own hooks, and the check at its end would blame it. The failure says an earlier file
 *   did it, not this one (bun then skips this file's tests: the run fails either way).
 */
export function noNetwork(): void {
  const file = callingFile();
  beforeAll(() => {
    if (globalThis.fetch !== STARTUP_FETCH) {
      globalThis.fetch = STARTUP_FETCH;
      throw new Error(
        `globalThis.fetch was already changed when ${file} began: an earlier file left it so, not this one ` +
          "(put right here; look for a file that sets fetch without the network guard)",
      );
    }
  });
  let saved: typeof fetch;
  beforeEach(() => {
    saved = globalThis.fetch;
    const refuse = (() => {
      throw new Error("a test tried to open a network connection");
    }) as unknown as typeof fetch; // cast: a stand-in that only throws (fetch's other members are never reached)
    globalThis.fetch = refuse;
  });
  afterEach(() => {
    globalThis.fetch = saved;
  });
  afterAll(() => {
    if (globalThis.fetch !== STARTUP_FETCH) {
      globalThis.fetch = STARTUP_FETCH;
      throw new Error(`${file} left globalThis.fetch changed when its tests ended: put back the fetch it started with`);
    }
  });
}
