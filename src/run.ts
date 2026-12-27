/**
 * A run: `bun src/run.ts <the run's folder>`, its config read from `config.toml` there (`config.ts`). Started afresh,
 * or carried on from where it last stopped (`saved.json` there, written as it goes and at each stop, so a crash carries
 * on from the last step saved). An interrupt or a terminate is the pause: the three loops stop (a model call or a
 * container call once sent is let finish first, and its answer kept), and where they stood is saved. A run whose starter
 * is gone pauses the same way: no one is left to stop it or see what it says, and a console started again would not know
 * it was going and could carry the same run on a second time, two processes on one folder and store.
 * SIGUSR2 asks for a new view of memory (`thinker/room.ts`); the run goes on.
 */
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type Config, readConfig, startedWith } from "./config.ts";
import { dockerFault } from "./container/docker.ts";
import { mendsOnCarryOn } from "./driver/driver.ts";
import { embedderFault } from "./driver/embed.ts";
import { openRouterFault } from "./driver/openrouter.ts";
import { stateReaderFault } from "./driver/state-reader.ts";
import { machineNow } from "./lib/dates.ts";
import { endLine, type RunEnd, runEnd, runFailed } from "./lib/ended.ts";
import { setTimeZone } from "./lib/zone.ts";
import { closeLog, logFor, openLog } from "./log/log.ts";
import { freshSaved, type Saved, savedFrom, saveFileIn } from "./saved.ts";
import { start, type ViewAsks } from "./start.ts";
import { nextRegionIn, storeIn } from "./store/store.ts";

const run = resolve(process.argv[2] ?? ".");
const savedFile = saveFileIn(run);
// (afresh, its regions numbered on from the store's last, `nextRegionIn`; read inside the run's try below)
const from = async (config: Config): Promise<Saved> =>
  existsSync(savedFile) ? savedFrom(await Bun.file(savedFile).json()) : freshSaved(config, nextRegionIn(storeIn(run)));

// how the run ended, written to `ended.json` there as it ends and said in a line, the exit code saying which
// (`lib/ended.ts`); a run going has none
const endedFile = join(run, "ended.json");
rmSync(endedFile, { force: true });

const pause = new AbortController();
// why the run was paused, where it was asked to
let asked = "it was asked to stop";
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    asked = `${signal} was sent`;
    pause.abort();
  });
}

const views: ViewAsks = {
  early: false,
  ask: () => {
    views.early = true;
  },
};
process.on("SIGUSR2", () => views.ask());

// the starter: the process `HARNESS_RUN_STARTER` names where it is set (the console sets it to its own, so a starter gone
// before this line is not missed), else the parent now; gone once the parent is no longer it (this process was
// reparented), looked for every second
// (a named process alive and not the parent did not start this run: the variable was inherited, as by a run started by
// hand from a shell that had it, and the parent is the starter; taken for the starter, it would pause the run at once)
const named = Number(process.env["HARNESS_RUN_STARTER"] ?? "");
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // (there, but not this user's to signal)
    return (error as NodeJS.ErrnoException).code === "EPERM"; // cast: what `kill` throws
  }
};
const starter =
  Number.isInteger(named) && named > 0 && (named === process.ppid || !alive(named)) ? named : process.ppid;
const watching = setInterval(() => {
  if (process.ppid !== starter && !pause.signal.aborted) {
    asked = "its starter was gone";
    pause.abort();
  }
}, 1000);

// the run's log: this process begun, and the stop written down as it is heard (one heard before now is written now)
openLog(run);
const heard = (): void => logFor("run").happened("a pause was asked", { asked });
if (pause.signal.aborted) {
  heard();
} else {
  pause.signal.addEventListener("abort", heard, { once: true });
}

let end: RunEnd;
// whether carrying on is likely to get past a failure, by its error (`mendsOnCarryOn`; null: it did not fail so)
let mends: string | null = null;
// what this process ran on, for the log (null: its config could not be read)
let models: Readonly<Record<string, string>> | null = null;
try {
  // (the config checked first: a mistake in it is the run's failure, said before anything is started)
  const config = await readConfig(run);
  models = {
    thinker: `${config.thinker.model} at effort ${config.thinker.effort}`,
    // (none named in a chat with no speaker)
    ...(config.withSpeaker ? { speaker: `${config.speaker.model} at effort ${config.speaker.effort}` } : {}),
    others: config.others.model,
  };
  // (then the embedder, the state reader, Docker and its image, and the OpenRouter key, each said in one line where it
  // is missing, before anything is started: a run without the embedder or the state reader would go on silently, its
  // memory finding less and keeping no state smells)
  const missing = (await Promise.all([embedderFault(), stateReaderFault(), dockerFault(), openRouterFault()])).filter(
    (one) => one !== null,
  );
  if (missing.length > 0) {
    throw new Error(missing.map((one) => one.replace(/\.$/, "")).join("; "));
  }
  // (the times every view shows are in the config's zone, as the transcripts' and the containers' are)
  setTimeZone(config.timeZone);
  // (what it starts with, written down and said)
  console.error(startedWith(run, config, existsSync(savedFile)));
  const ended = await start(run, config, await from(config), pause.signal, views);
  end = runEnd(ended, asked);
  const failed = Object.values(ended).find((one) => one.why === "failed");
  if (end.how === "failed" && failed?.why === "failed") {
    mends = mendsOnCarryOn(failed.error);
  }
} catch (error) {
  // (it could not start, or failed outside its parts: nothing new is saved)
  end = runFailed(error);
}
clearInterval(watching);
const ended = { at: machineNow(), ...end, ...(mends === null ? {} : { mends }) };
writeFileSync(endedFile, `${JSON.stringify(ended)}\n`);
console.error(`the run ended: ${endLine(end)}`);
closeLog(end.how, { ...ended, models });
process.exit(end.exit);
