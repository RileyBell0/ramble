/**
 * The child inside a side's container, reached by `docker exec -i` (`connection.ts`; bundled to `/opt/harness-tools`): one
 * JSON line in for each act, one JSON line out with its answer, one act at a time. Each line is `{ data }`, the act or
 * the answer as JSON in base64, so any bytes go through; an exception of our tool code is answered `{ failed }`. The
 * home is the container's `HOME`, and a relative path starts from the folder it was started in (`tools/paths.ts`,
 * `Place`).
 *
 * Where `HARNESS_OWNER` (`uid:gid`) is set (on Linux, where root's writes on a bind mount come out root's on the host),
 * after each act what root made in the folders it writes is given to that user. Its input ending, or SIGTERM, stops
 * every command it started and ends it.
 */

import { join } from "node:path";
import { createInterface } from "node:readline";
import { type Act, act } from "./tools/act.ts";
import type { Place } from "./tools/paths.ts";
import { stopAll } from "./tools/shell.ts";

/** One request: an act. */
type Request = Readonly<{ data: string }>;
/** One answer: the act's answer, or why our code failed running it. */
export type Response = Readonly<{ data: string }> | Readonly<{ failed: string }>;

export const encoded = (value: unknown): string => Buffer.from(JSON.stringify(value), "utf8").toString("base64");
export const decoded = (data: string): unknown => JSON.parse(Buffer.from(data, "base64").toString("utf8"));

async function main(): Promise<void> {
  const home = process.env["HOME"] ?? "/root";
  const place: Place = { home, root: process.cwd() };
  const owner = process.env["HARNESS_OWNER"];
  // read, then taken out of what a command inherits: a model's shell sees only the image's environment with its home
  // and zone
  delete process.env["HARNESS_OWNER"];
  const handBack = () => {
    if (owner !== undefined) {
      // (the folders it is given, its notes and the shared folder: what is mounted from the host and written to)
      Bun.spawnSync(
        ["chown", "-R", "-h", "--from=0", owner, join(home, "given"), join(home, "notes"), join(home, "collab")],
        {
          stdout: "ignore",
          stderr: "ignore",
        },
      );
    }
  };
  const end = () => {
    stopAll();
    handBack();
    process.exit(0);
  };
  process.on("SIGTERM", end);
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY })) {
    if (line.trim() === "") {
      continue;
    }
    const request = JSON.parse(line) as Request; // cast: the line is the parent's, written by `connection.ts`
    let response: Response;
    try {
      const answer = await act(decoded(request.data) as Act, place); // cast: as above
      response = { data: encoded(answer) };
    } catch (error) {
      response = { failed: error instanceof Error ? error.message : String(error) };
    } finally {
      handBack();
    }
    process.stdout.write(`${JSON.stringify(response)}\n`);
  }
  end();
}

if (import.meta.main) {
  await main();
}
