/**
 * Talking to a side's container: a child inside it (`child.ts`), reached by `docker exec -i`, runs each act and answers,
 * one at a time. What a tool answers is passed on as it came. Every act has a deadline, past which the call is answered
 * so and a fresh child started. Only a failure of ours (the container gone, the child unreachable) rejects, a
 * `ContainerGone`, which ends the side's loop.
 */

import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { machineNow } from "../lib/dates.ts";
import type { Tools } from "../shared/tool-run.ts";
import type { WriteNote } from "../shared/tools/note.ts";
import { prompt } from "../shared/tools/prompts.ts";
import { type Response as Answered, decoded, encoded } from "./child.ts";
import { docker, said } from "./docker.ts";
import type { Act } from "./tools/act.ts";
import type { Answer } from "./tools/call.ts";
import type { NoteAnswer } from "./tools/note.ts";
import { shellTimeout } from "./tools/shell.ts";

/** Where the child's bundle is in the container, and the file it runs. */
export const TOOLS_AT = "/opt/harness-tools";
export const CHILD = "workspace-child.js";

/** Every act's deadline, and what a command has past its own timeout. */
const ACT_DEADLINE_MS = 10 * 60_000;
const SHELL_SLACK_MS = 60_000;
/** How long the child is given to end on SIGTERM before SIGKILL. */
const CLOSE_GRACE_MS = 2_000;

/** A container to talk to: whose it is, its name in Docker, the side's home in it, and `docker exec`'s options for its user. */
export type Box = Readonly<{ side: string; name: string; home: string; user: readonly string[] }>;

export type Connection = Readonly<{
  /** One act run in its turn: its answer, or "late" where it passed its deadline. Once sent, a stop lets it finish. */
  ask: (request: Act, deadlineMs: number, stop: AbortSignal) => Promise<Answered | "late">;
  close: () => Promise<void>;
}>;

/** An act the child could not answer: never sent, so never run; sent, so perhaps run in part; or not known which. */
class ContainerGone extends Error {
  constructor(
    message: string,
    readonly when: "in flight" | "never sent" | "not known",
  ) {
    super(message);
  }
}

// -- the connection --------------------------------------------------------------------------------------------------

/** Our connection to a container: its child, started as the first act needs it and again where one ended. */
export function connect(box: Box): Connection {
  let child: Child | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  // a container found stopped is started again once; stopped a second time, the call fails
  let restarted = false;

  const start = async (): Promise<Child> => {
    if ((await docker(["inspect", "--format", "{{.State.Running}}", box.name])).trim() !== "true") {
      if (restarted) {
        throw new Error(`the ${box.side}'s container ${box.name} is not running`);
      }
      restarted = true;
      await docker(["start", box.name]);
    }
    // a child left by a run that ended without closing is stopped first, with the commands it started
    await docker(["exec", box.name, "pkill", "-f", CHILD]).catch(() => undefined);
    const started: Child = startChild(box, () => {
      if (child === started) {
        child = null;
      }
    });
    return started;
  };

  const close = async (): Promise<void> => {
    const ending = child;
    child = null;
    await ending?.stop();
  };

  const run = async (request: Act, deadlineMs: number, stop: AbortSignal): Promise<Answered | "late"> => {
    stop.throwIfAborted();
    child ??= await start().catch((error: unknown) => {
      throw new ContainerGone(`the ${box.side}'s container could not be reached: ${said(error)}`, "never sent");
    });
    const answer = await within(deadlineMs, child.ask(request));
    if (answer === "late") {
      await close();
      child = await start().catch((error: unknown) => {
        throw new ContainerGone(
          `the ${box.side}'s call passed its deadline and no new child could be made in its container: ${said(error)}`,
          "not known",
        );
      });
    }
    return answer;
  };

  return {
    ask: (request, deadlineMs, stop) => {
      const mine = queue.then(() => run(request, deadlineMs, stop));
      queue = mine.catch(() => undefined);
      return mine;
    },
    close,
  };
}

/** What `answer` gives, or "late" where it takes longer than `ms`. */
async function within<A>(ms: number, answer: Promise<A>): Promise<A | "late"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((done) => {
    timer = setTimeout(() => done("late"), ms);
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

// -- its child -------------------------------------------------------------------------------------------------------

/** One child running in the container, asked one act at a time. */
type Child = Readonly<{ ask: (request: Act) => Promise<Answered>; stop: () => Promise<void> }>;

function startChild(box: Box, ended: () => void): Child {
  // on Linux, what root writes in a mounted folder is root's on the host too: the child hands it back to this user
  const owner = process.platform === "linux" ? [`HARNESS_OWNER=${process.getuid?.()}:${process.getgid?.()}`] : [];
  const env = [`HOME=${box.home}`, ...owner].flatMap((one) => ["--env", one]);
  // (`--no-env-file`: Bun loads no `.env` of the folder worked in, so no command inherits one)
  const run = ["bun", "--no-env-file", `${TOOLS_AT}/${CHILD}`];
  const running = spawn("docker", ["exec", "-i", ...box.user, "--workdir", box.home, ...env, box.name, ...run], {
    detached: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const over = () => running.exitCode !== null || running.signalCode !== null;
  // the act sent and not answered yet
  let waiting: Readonly<{ answered: (answer: Answered) => void; failed: (error: Error) => void }> | null = null;

  createInterface({ input: running.stdout, crlfDelay: Number.POSITIVE_INFINITY }).on("line", (line) => {
    if (line.trim() !== "") {
      waiting?.answered(JSON.parse(line) as Answered); // cast: written by our child
      waiting = null;
    }
  });
  let errors = "";
  running.stderr.on("data", (chunk: Buffer) => {
    errors = (errors + chunk.toString("utf8")).slice(-2_000);
  });
  running.on("exit", (code, signal) => {
    ended();
    const how = signal === null ? `exit code ${code}` : `signal ${signal}`;
    const why = errors === "" ? how : `${how}; ${errors.trim()}`;
    waiting?.failed(
      new ContainerGone(
        `the ${box.side}'s container is gone (its tools ended: ${why}): the call was in flight, so it may have run`,
        "in flight",
      ),
    );
    waiting = null;
  });

  return {
    ask: (request) =>
      new Promise((answered, failed) => {
        if (over() || !running.stdin.writable) {
          failed(
            new ContainerGone(
              `the ${box.side}'s container is gone (its tools ended before the call): the call was never sent`,
              "never sent",
            ),
          );
          return;
        }
        waiting = { answered, failed };
        running.stdin.write(`${JSON.stringify({ data: encoded(request) })}\n`, (error) => {
          if (error) {
            waiting = null;
            failed(
              new ContainerGone(
                `the ${box.side}'s container could not be reached (${error.message}): whether the call was sent is not known`,
                "not known",
              ),
            );
          }
        });
      }),
    stop: async () => {
      if (over()) {
        return;
      }
      const exited = new Promise<void>((done) => running.once("exit", () => done()));
      running.kill("SIGTERM");
      const killed = setTimeout(() => running.kill("SIGKILL"), CLOSE_GRACE_MS);
      await exited;
      clearTimeout(killed);
    },
  };
}

// -- what a side's loop is given -------------------------------------------------------------------------------------

/**
 * A side's ordinary tools, each call run in its container. A call may end the child it runs in (a `pkill bun`, say): the
 * loop ends, and carried on, makes that call again first. Where it ends the child a second time, it is answered so and
 * the run goes on, or each carry-on would end the same way. `endedFile` keeps the call that ended the child until the
 * next one is answered.
 */
export function toolsOver(connection: Connection, endedFile: string): Tools {
  let endedLast = existsSync(endedFile) ? readFileSync(endedFile, "utf8") : null;
  const forget = () => rmSync(endedFile, { force: true });
  return async (call, stop) => {
    const { name, args } = call;
    const deadline = name === "shell" ? shellTimeout(args) + SHELL_SLACK_MS : ACT_DEADLINE_MS;
    const key = JSON.stringify({ name, args });
    // (only a connection's first call can be the one made again)
    const before = endedLast;
    endedLast = null;
    const response = await connection.ask({ kind: "tool", name, args }, deadline, stop).catch((error: unknown) => {
      if (!(error instanceof ContainerGone && error.when === "in flight")) {
        throw error;
      }
      if (before !== key) {
        writeFileSync(endedFile, key);
        throw error;
      }
      return "ended it twice" as const;
    });
    if (before !== null) {
      forget();
    }
    if (response === "ended it twice") {
      return { text: `${name} failed: the workspace ended during this call, twice.`, refused: true };
    }
    if (response === "late") {
      return { text: lateSaid(name, deadline), refused: true };
    }
    if ("failed" in response) {
      return { text: `${name} failed: ${response.failed}`, refused: true };
    }
    const { text, file, refused } = decoded(response.data) as Answer; // cast: our child's answer to a tool's act
    return {
      text,
      ...(file === undefined ? {} : { brought: { source: { kind: "file", path: file }, at: machineNow() } }),
      ...(refused ? { refused } : {}),
    };
  };
}

/** Writing a side's note in its container (`shared/tools/note.ts`): the text read back, or the refusal. */
export function notesOver(connection: Connection, side: string): WriteNote {
  return async (path, text, stop) => {
    const response = await connection.ask({ kind: "note", path, text }, ACT_DEADLINE_MS, stop);
    if (response === "late") {
      return { said: lateSaid("note", ACT_DEADLINE_MS) };
    }
    if ("failed" in response) {
      throw new Error(`the ${side}'s note could not be written: ${response.failed}`);
    }
    const answer = decoded(response.data) as NoteAnswer; // cast: our child's answer to a note's act
    return "outside" in answer ? { said: prompt("note_not-under-notes", { path }) } : answer;
  };
}

const lateSaid = (tool: string, deadlineMs: number): string =>
  `${tool} did not finish within ${Math.round(deadlineMs / 1000)} seconds, so the call was stopped.`;
