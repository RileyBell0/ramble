/** ripgrep as grep, glob and list run it (opencode v2.4.3's `ripgrep.ts`; list's, v1's). */

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

/** How many results grep and glob give where the call names no limit. */
export const SEARCH_LIMIT = 100;
export const SEARCH_TIMEOUT_MS = 30_000;
const RG_ERROR_BYTES = 8 * 1024;

type Ripped<A> = Readonly<{ rows: readonly A[]; code: number | null; stderr: string }> | "timed out";

/**
 * ripgrep run in `cwd`: each line of its output that `parse` takes, stopped once it has given `most` or at `timeout`
 * ms ("timed out"), with how it ended and the start of what it said on stderr.
 */
export function ripgrep<A>(
  args: readonly string[],
  cwd: string,
  most: number,
  parse: (line: string) => A | undefined,
  timeout?: number,
): Promise<Ripped<A>> {
  return new Promise((done) => {
    const child = spawn("rg", args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    const rows: A[] = [];
    let stderr = "";
    let ended = false;
    const end = (out: Ripped<A>) => {
      if (!ended) {
        ended = true;
        clearTimeout(timer);
        child.kill("SIGKILL");
        done(out);
      }
    };
    const timer = timeout === undefined ? undefined : setTimeout(() => end("timed out"), timeout);
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < RG_ERROR_BYTES) {
        stderr += chunk.toString("utf8");
      }
    });
    createInterface({ input: child.stdout, crlfDelay: Number.POSITIVE_INFINITY }).on("line", (line) => {
      const row = ended || line === "" ? undefined : parse(line);
      if (row !== undefined) {
        rows.push(row);
        if (rows.length >= most) {
          end({ rows, code: null, stderr });
        }
      }
    });
    child.on("error", (error) => end({ rows, code: -1, stderr: error.message }));
    child.on("close", (code) => end({ rows, code, stderr }));
  });
}

/** A path ripgrep printed, from its folder: no leading `./` or `/`. */
export const normalized = (value: string): string =>
  value
    .replace(/^(?:\.[\\/])+/u, "")
    .replace(/^[\\/]+/u, "")
    .replaceAll("\\", "/");

export const searchTimedOut = `Search timed out after ${SEARCH_TIMEOUT_MS / 1000} seconds. Consider using a more specific path or pattern.`;

export const truncatedNote = (shown: number): string =>
  `(Results are truncated: showing first ${shown} results. Consider using a more specific path or pattern.)`;

/** ripgrep's own refusal of a glob (rg 13 leaves out its name), as opencode reads it, or undefined. */
export function globRefused(ran: Exclude<Ripped<unknown>, "timed out">): string | undefined {
  const prefix = /^(?:rg: )?error parsing glob /.exec(ran.stderr);
  return ran.code === 2 && prefix !== null ? ran.stderr.slice(prefix[0].length).trimEnd() : undefined;
}
