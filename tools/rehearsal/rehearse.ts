/**
 * The rehearsal: a real `src/` process, its real containers, store and files, walked through its cases with only the
 * model providers stood in (`standin.ts`, started here), so nothing can be spent. Headless; it prints what each case
 * found and writes `report.json` in `--out`.
 *
 *   bun tools/rehearsal/rehearse.ts --out DIR [--port N] [--keep-containers] [--slow-cases] [--repo DIR]
 *     [--probe no-speaker] [--claude-dreamer] [--speaker-on-plan]
 *
 * `--repo`: the checkout whose `src/` is run (this one by default), so two checkouts can be compared on the same cases.
 *
 * `--out` must not exist (a fresh temp folder): it holds the run's folder (`run/`), the folder worked in (`work/`), the
 * stand-in's log (`standin.jsonl`) and the report. The run is started as the console starts one (`bun --no-env-file
 * src/run.ts <run>`, `HARNESS_RUN_STARTER` this process), its environment the providers' addresses at the stand-in and
 * dummy keys, so nothing can reach a real provider even by mistake. Docker must be running: the run makes two
 * containers, removed at the end by their names (only those).
 *
 * It waits on what it is waiting for, never a fixed number of seconds: the run at rest by its own record (`rested`), a
 * reply, a file taken, a line of the stand-in's; a limit on each only bounds a failure. The run's own timed waits sleep
 * a small share of their seconds (`TIME_SCALE`), and the stand-in's slow answers take `SLOW` seconds. It prints each
 * case's seconds, with what they went on, and the whole.
 */

import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { claudeCalls } from "../console/claude-calls.ts";
import { type Ran, ranIn } from "./ran.ts";
import { DREAMER_STAGES, DREAMER_UNREADABLE, FIRST_LINE } from "./script.ts";

const HERE = resolve(import.meta.dir, "..", "..");
const args = process.argv.slice(2);
/** `--speaker-on-plan` : the speaker through Claude Code, which asks the stand-in in place of the API. */
const ON_PLAN = args.includes("--speaker-on-plan");
/** The speaker's table in a run's config: a chat has a speaker only where it is there. */
const SPEAKER = `\n[speaker]\non_plan = ${ON_PLAN}\n`;
const option = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const OUT = resolve(option("--out") ?? "");
const PORT = Number(option("--port") ?? "18731");
const KEEP = args.includes("--keep-containers");
/** Whether the cases about a wait, a retry or a timeout are run (3, 4, 4c, 5c, 7, 8, 16, 17, 18b). */
const SLOW_CASES = args.includes("--slow-cases");
const REPO = resolve(option("--repo") ?? HERE);
const TREE = "src";
/** The store's table of links, and the kind of one between two memories. */
const LINKS = "links";
const LINKED = "linked_to";
if (option("--out") === undefined || existsSync(OUT)) {
  console.error("--out DIR is needed, and must not exist yet");
  process.exit(2);
}
/** The run's folder: `run/`, and for the last case, a chat begun with no speaker, `alone/`. */
let RUN = join(OUT, "run");
/** Every run folder the rehearsal made, for its containers' removal at the end. */
const RUNS = [RUN];
const WORK = join(OUT, "work");
const LOG = join(OUT, "standin.jsonl");
const BASE = `http://127.0.0.1:${PORT}`;
/** Claude's calls go by way of the console's own limit, as a live chat's do. */
const CLAUDE = claudeCalls({ keys: ["stand-in"], upstream: BASE });
/**
 * The share of their seconds the run's own timed waits sleep (`src/lib/time-scale.ts`): the driver's ladder between
 * sends (2, 5, 15, 20, 40, 80, 160 and 10 s, case 4) and the speaker's wait's timeout (60 s, case 18b) are ridden out
 * in a two-hundred-and-fiftieth.
 */
const TIME_SCALE = 0.004;
/** The seconds a call the stand-in is told to answer slowly takes (cases 3, 7 and 8): a stop that waits for it shows
 * against one that does not, which takes well under a second. */
const SLOW = 1;
/** The seconds an answer held for a stop takes if nothing lets it go (cases 3 and 8, which let it go: `pause`). */
const HELD = 60;
/** How long after a stop is sent the run is looked at, to see it is waiting for the answer held (a stop that does
 * not wait is out in well under this). */
const HELD_LOOK_MS = 400;

// -- the folders ----------------------------------------------------------------------------------------------------------

/** The person's chat line, as the console writes one (`tools/console/drive.ts`). */
const personLine = (text: string): string =>
  `${JSON.stringify({ id: crypto.randomUUID(), from: "Sam", at: Date.now() / 1000, kind: "message", text })}\n`;

function lay(): void {
  mkdirSync(RUN, { recursive: true });
  mkdirSync(WORK, { recursive: true });
  writeFileSync(
    join(WORK, "README.md"),
    "# Garden project\n\nA small garden. The watering days are in schedule.csv; open questions are in notes.txt.\nThe hose reaches the back bed only with the extension.\nNothing else is planned yet.\n",
  );
  writeFileSync(join(WORK, "schedule.csv"), "day,task\nMon,water\nWed,water\nFri,water\n");
  writeFileSync(
    join(WORK, "notes.txt"),
    "Open questions:\n- Is the hose long enough for the far bed?\n- Should the hose be replaced before summer?\n",
  );
  // (`--claude-dreamer`: the dreamer's look on Claude Sonnet at high, `[claude.dreamer]`; left out, the
  // config's own default, which is on the Claude route too)
  const onClaude = args.includes("--claude-dreamer")
    ? '\n[claude.dreamer]\nmodel = "claude-sonnet-5-6"\neffort = "high"\n'
    : "";
  writeFileSync(
    join(RUN, "config.toml"),
    `folder = ${JSON.stringify(WORK)}\ntime_zone = "Europe/Lisbon"\n${SPEAKER}${onClaude}`,
  );
  writeFileSync(join(RUN, "chat.jsonl"), personLine("What does the project folder hold?"));
}

/** The containers a run makes (`src/container/container.ts`, `containerFor`: named by the run's folder). */
const containersOf = (run: string): string[] => {
  const hash = createHash("sha256").update(resolve(run)).digest("hex").slice(0, 12);
  return [`harness-thinker-${hash}`, `harness-speaker-${hash}`];
};
/** The containers every run of the rehearsal made, or would have. */
const containers = (): string[] => RUNS.flatMap(containersOf);

/** The run's environment: what the console passes on, the providers at the stand-in, every key a dummy. */
function runEnv(starter: number): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const name of ["PATH", "HOME", "TMPDIR", "LANG", "USER", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG"]) {
    const value = process.env[name];
    if (value !== undefined) {
      kept[name] = value;
    }
  }
  return {
    ...kept,
    TZ: "Europe/Lisbon",
    HARNESS_OPENROUTER_URL: `${BASE}/api/v1/chat/completions`,
    HARNESS_CLAUDE_URL: CLAUDE.url,
    HARNESS_CLAUDE_CODE_URL: BASE,
    HARNESS_EMBED_URL: BASE,
    HARNESS_STATE_URL: BASE,
    OPENROUTER_API_KEY: "rehearsal-dummy-key",
    ANTHROPIC_API_KEY: "rehearsal-dummy-key",
    HARNESS_RUN_STARTER: String(starter),
    HARNESS_REHEARSAL_TIME_SCALE: String(TIME_SCALE),
  };
}

// -- reading what the run left --------------------------------------------------------------------------------------------

// (a log read again and again while a case waits is read from where the last reading ended: parsing the whole of it at
// each look would slow every wait)
const read = new Map<string, { file: number; bytes: number; lines: Record<string, unknown>[] }>();
const lines = (file: string): Record<string, unknown>[] => {
  if (!existsSync(file)) {
    read.delete(file);
    return [];
  }
  // (read on only where it is the same file grown: a log only ever grows; one written anew, as `ended.json` is and
  // as the run's record is when it is rolled over, is another file, or a shorter one, and is read from its start)
  const { size, ino } = statSync(file);
  let had = read.get(file);
  if (had === undefined || had.file !== ino || size < had.bytes || !file.endsWith(".jsonl")) {
    had = { file: ino, bytes: 0, lines: [] };
    read.set(file, had);
  }
  if (size > had.bytes) {
    const fd = openSync(file, "r");
    try {
      const more = Buffer.alloc(size - had.bytes);
      readSync(fd, more, 0, more.length, had.bytes);
      // (only whole lines: one still being written is read the next time)
      const whole = more.subarray(0, more.lastIndexOf(10) + 1);
      for (const line of whole.toString("utf8").split("\n")) {
        if (line.trim() !== "") {
          const parsed: unknown = JSON.parse(line);
          had.lines.push(
            typeof parsed === "object" && parsed !== null ? Object.fromEntries(Object.entries(parsed)) : {},
          );
        }
      }
      had.bytes += whole.length;
    } finally {
      closeSync(fd);
    }
  }
  return had.lines.slice();
};

const chat = (): Record<string, unknown>[] => lines(join(RUN, "chat.jsonl"));
/** What the run did, as the run itself kept it (`ran.ts`). */
let reading: { run: string; ran: Ran } | null = null;
const ran = (): Ran => {
  if (reading?.run !== RUN) {
    reading = { run: RUN, ran: ranIn(RUN) };
  }
  return reading.ran;
};
const calls = (): Record<string, unknown>[] => ran().calls();
const standin = (): Record<string, unknown>[] => lines(LOG);
const ended = (): Record<string, unknown> | null => lines(join(RUN, "ended.json"))[0] ?? null;
const replies = (): Record<string, unknown>[] =>
  chat().filter((line) => line.from === "speaker" && line.kind === "message");

/** Each non-empty table's row count. */
function storeCounts(): Record<string, number> {
  const file = join(RUN, "memory", "store.sqlite");
  if (!existsSync(file)) {
    return {};
  }
  const db = new Database(file, { readonly: true });
  try {
    const tables = db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all();
    const counts: Record<string, number> = {};
    for (const row of tables) {
      const name = typeof row === "object" && row !== null && "name" in row ? String(row.name) : "";
      const count = db.query(`SELECT count(*) AS n FROM "${name}"`).get();
      const n = typeof count === "object" && count !== null && "n" in count ? Number(count.n) : 0;
      if (n > 0) {
        counts[name] = n;
      }
    }
    return counts;
  } finally {
    db.close();
  }
}

async function control(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const reply = await fetch(`${BASE}/control`, { method: "POST", body: JSON.stringify(body) });
  const parsed: unknown = await reply.json();
  return typeof parsed === "object" && parsed !== null ? Object.fromEntries(Object.entries(parsed)) : {};
}

/** Waits until `ready` holds, checked every hundredth of a second, or `seconds` pass (then false). */
async function until(ready: () => boolean, seconds: number): Promise<boolean> {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    if (ready()) {
      return true;
    }
    await Bun.sleep(10);
  }
  return ready();
}

/** Seconds spent in each kind of wait since the last case was recorded, printed with it. */
const spent: Record<string, number> = {};
async function counted<T>(kind: string, work: Promise<T>): Promise<T> {
  const from = Date.now();
  try {
    return await work;
  } finally {
    spent[kind] = (spent[kind] ?? 0) + (Date.now() - from) / 1000;
  }
}

/**
 * Whether the process `pid` of the run is at rest, by its own record (`ran.ts`), and no slow answer of the stand-in's is
 * still out: each asked for given (`late`) or its caller gone before it was (`gone`).
 */
function restingNow(pid: number): boolean {
  const log = standin();
  return (
    ran().atRest(pid) &&
    log.filter((line) => line.slow !== undefined).length ===
      log.filter((line) => line.late === true || line.gone === true).length
  );
}

/**
 * The run come to rest: `restingNow` holding, with nothing new begun for a moment (`STILL`, `ran.ts`). Within a piece
 * of work the run goes from one recorded thing to the next in well under a tenth of a second, so the moment only lets a
 * step that follows another at once begin.
 */
function rested(going: { child: { pid: number } }, most = 120, or: () => boolean = () => false): Promise<boolean> {
  const pid = going.child.pid;
  return counted(
    "rest",
    until(() => or() || restingNow(pid), most),
  );
}

// -- one start of the run -------------------------------------------------------------------------------------------------

type Going = { child: ReturnType<typeof Bun.spawn>; exited: Promise<number> };

function startRun(): Going {
  const log = join(RUN, "process.log");
  appendFileSync(log, `\n--- started by the rehearsal ${new Date().toISOString()}\n`);
  const child = Bun.spawn([process.execPath, "--no-env-file", join(REPO, TREE, "run.ts"), RUN], {
    cwd: REPO,
    env: runEnv(process.pid),
    stdin: "ignore",
    // (appended to, as the console keeps it: the file's earlier starts kept)
    stdout: openSync(log, "a"),
    stderr: openSync(log, "a"),
  });
  return { child, exited: child.exited };
}

/** The process log's lines since the last start. */
const said = (): string =>
  (readFileSync(join(RUN, "process.log"), "utf8").split("--- started by the rehearsal").at(-1) ?? "").trim();

type Found = { case: string; expected: string; pass: boolean; evidence: Record<string, unknown>; seconds?: number };
const found: Found[] = [];
// (each case's seconds, from the one before it was recorded, so a slow one shows)
const began = Date.now();
let lastRecorded = began;
const record = (one: Found): void => {
  const seconds = Math.round((Date.now() - lastRecorded) / 100) / 10;
  lastRecorded = Date.now();
  found.push({ ...one, seconds });
  const waits = Object.entries(spent)
    .map(([k, v]) => `${k} ${Math.round(v * 10) / 10}`)
    .join(", ");
  for (const k of Object.keys(spent)) {
    delete spent[k];
  }
  console.log(
    `\n== ${one.case}: ${one.pass ? "PASS" : "NOT AS EXPECTED"} (${seconds} s; ${waits || "no waits"})\n   expected: ${one.expected}`,
  );
  console.log(JSON.stringify(one.evidence, null, 2));
};

/**
 * The stand-in asked nothing new for 0.3 s: before a stop whose case reads "nothing sent after the stop" off the
 * stand-in's log from a place in it. A request the run sent just before the stop (the speaker's next, a few
 * milliseconds behind the call the case waited to see) would else be logged after that place and read as sent after.
 */
function askedNothingNew(most = 10): Promise<boolean> {
  let length = standin().length;
  let since = Date.now();
  return counted(
    "rest",
    until(() => {
      const now = standin().length;
      if (now !== length) {
        length = now;
        since = Date.now();
      }
      return Date.now() - since >= 300;
    }, most),
  );
}

/**
 * The run's exit code, or null where it has not exited within `most` seconds. The timer is cleared once the run has
 * exited: left pending, the last one would keep the rehearsal's own process alive for up to two minutes after the
 * report is printed.
 */
async function exitWithin(going: Going, most: number): Promise<number | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), most * 1000);
  });
  try {
    return await Promise.race([going.exited, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The run told to stop as the console tells it (SIGTERM), and its exit code and how long it took. `held`: a slow answer
 * is out, which the stop is to wait for: a moment after the stop is sent the run is looked at (`waited`: still going,
 * so it waited), and only then is the answer let go, so the case takes no longer than the looking.
 */
async function pause(
  going: Going,
  most = 120,
  held = false,
): Promise<{ code: number | null; seconds: number; waited: boolean }> {
  const began = Date.now();
  going.child.kill("SIGTERM");
  let waited = false;
  if (held) {
    waited = (await Promise.race([going.exited, Bun.sleep(HELD_LOOK_MS).then(() => null)])) === null;
    await control({ release: true });
  }
  const code = await counted("pause", exitWithin(going, most));
  return { code, seconds: (Date.now() - began) / 1000, waited };
}

async function exitOf(going: Going, most: number): Promise<number | null> {
  return counted("exit", exitWithin(going, most));
}

// -- the cases ------------------------------------------------------------------------------------------------------------

/** 1. A plain run: in, worked, replied, a region learned, paused by SIGTERM. */
async function plain(): Promise<void> {
  await control({ reset: true });
  const going = startRun();
  // the first line of work done (its last step is a rest), and learning settled
  const worked = await until(
    () =>
      standin().filter((line) => line.part === "thinker" && typeof line.step === "number").length >= FIRST_LINE.length,
    240,
  );
  const settled = await rested(going, 240);
  const before = { replies: replies().length, store: storeCounts() };
  const stopped = await pause(going);
  const end = ended();
  record({
    case: "1 plain run",
    expected:
      "the message goes in, the thinker works, the speaker replies, a region is learned; SIGTERM: exit 0, paused as asked, saved.json",
    pass:
      worked &&
      settled &&
      before.replies >= 1 &&
      (before.store.memories ?? 0) > 0 &&
      stopped.code === 0 &&
      end?.how === "paused as asked" &&
      existsSync(join(RUN, "saved.json")),
    evidence: {
      worked,
      settled,
      replies: replies().map((line) => line.text),
      store: before.store,
      calls: callsByPart(),
      stopped,
      ended: end,
      saved: existsSync(join(RUN, "saved.json")),
      said: said().slice(-1500),
    },
  });
}

/** Calls on the run's record, by part (and those refused). */
function callsByPart(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const line of calls()) {
    const key = `${String(line.part)}${line.refused === undefined ? "" : " (refused)"}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/** The chat's ids, person's and speaker's: none twice; and how many replies came after the last person's line. */
function chatCheck(): Record<string, unknown> {
  const all = chat();
  const ids = all.map((line) => String(line.id));
  // (a `rested` line has an empty one, given no id)
  const cids = all.flatMap((line) => (typeof line.cid === "string" && line.cid !== "" ? [line.cid] : []));
  const lastPerson = all.findLastIndex((line) => line.from === "Sam");
  return {
    lines: all.length,
    idsUnique: new Set(ids).size === ids.length,
    cids,
    cidsUnique: new Set(cids).size === cids.length,
    repliesAfterLastPerson: all
      .slice(lastPerson + 1)
      .filter((line) => line.from === "speaker" && line.kind === "message").length,
  };
}

/** 2. Carried on: a second message taken and answered once; ids go on. */
async function carryOn(): Promise<void> {
  const repliesBefore = replies().length;
  const going = startRun();
  await rested(going);
  appendFileSync(join(RUN, "chat.jsonl"), personLine("Which days is the garden watered?"));
  const answered = await until(() => replies().length > repliesBefore, 120);
  await rested(going, 120);
  const check = chatCheck();
  const stopped = await pause(going);
  const state = await control({});
  record({
    case: "2 carry on",
    expected: "starts from saved.json, takes the second message, replies once; no id twice, nothing lost",
    pass:
      answered &&
      check.idsUnique === true &&
      check.cidsUnique === true &&
      check.repliesAfterLastPerson === 1 &&
      stopped.code === 0,
    evidence: {
      answered,
      chat: check,
      replies: replies().map((line) => line.text),
      stopped,
      ended: ended(),
      repeats: state.repeats,
      said: said().slice(-1500),
    },
  });
}

/** 3. A pause landing while a thinker call is in flight: the call finishes, nothing new is sent; carried on, no step twice. */
async function pauseInFlight(): Promise<void> {
  const going = startRun();
  await rested(going);
  // (held out until the stop has been seen to wait for it)
  await control({ slow: HELD });
  const marker = standin().length;
  appendFileSync(join(RUN, "chat.jsonl"), personLine("Is the hose long enough?"));
  const inFlight = await until(
    () =>
      standin()
        .slice(marker)
        .some((line) => line.slow !== undefined),
    60,
  );
  await askedNothingNew();
  const sentAt = standin().length;
  const stopped = await pause(going, 90, true);
  // (requests that arrived after the SIGTERM: the in-flight call's own answer, marked `late`, is not one)
  const afterPause = standin()
    .slice(sentAt)
    .filter((line) => line.late !== true && line.control === undefined);
  const stepsBefore = standin()
    .filter((line) => line.part === "thinker")
    .map((line) => line.step);
  // carried on: the call's step is not asked again
  const again = startRun();
  const resumed = await until(() => replies().length > 0 && chatCheck().repliesAfterLastPerson === 1, 120);
  await rested(again, 120);
  const state = await control({});
  const stepsAfter = standin()
    .filter((line) => line.part === "thinker")
    .map((line) => line.step);
  const stopped2 = await pause(again);
  record({
    case: "3 pause in flight",
    expected:
      "SIGTERM mid-call: the call finishes (the stop waits for it), nothing new is sent, exit 0 and saved; carried on, the step is not asked again",
    pass:
      inFlight &&
      stopped.code === 0 &&
      stopped.waited &&
      afterPause.length === 0 &&
      (Array.isArray(state.repeats) ? state.repeats.length === 0 : false) &&
      resumed,
    evidence: {
      inFlight,
      stopped,
      sentAfterPause: afterPause,
      ended: ended(),
      stepsBefore,
      stepsAfter,
      repeats: state.repeats,
      resumed,
      chat: chatCheck(),
      stopped2,
      said: said().slice(-1500),
    },
  });
}

/** 4. A part failing past its retries: exit 1 naming it; carried on with the switch off, it recovers. */
async function failure(): Promise<void> {
  const going = startRun();
  await rested(going);
  await control({ fail: { part: "thinker", status: 500, times: 50 } });
  appendFileSync(join(RUN, "chat.jsonl"), personLine("What is in tally.txt?"));
  const code = await exitOf(going, 120);
  const end = ended();
  await control({ clear: true });
  const repliesBefore = replies().length;
  const again = startRun();
  const recovered = await until(() => replies().length > repliesBefore, 120);
  await rested(again, 120);
  const stopped = await pause(again);
  record({
    case: "4 a part fails",
    expected:
      "the thinker's calls answered 500 for good: sent nine times up the ladder (2, 5, 15, 20, 40, 80, 160, 10 s), then exit 1, ended.json names the thinker and the error; carried on, it recovers",
    pass: code === 1 && end?.how === "failed" && end?.by === "thinker" && recovered && stopped.code === 0,
    evidence: {
      code,
      ended: end,
      recovered,
      replies: replies().map((line) => line.text),
      stopped,
      said: said().slice(-1500),
    },
  });
}

/**
 * 4b. A background part failing at once (a 400: no wait mends it): the first look of the new chat message. Exit 1 by
 * the work; carried on, the look is made again and the run goes on.
 */
async function backgroundFailure(): Promise<void> {
  const going = startRun();
  await rested(going);
  // (every reading until the switch is cleared: the failed look is asked once more 10 s on, and other readings go on
  // beside it)
  await control({ fail: { part: "reading", status: 400, times: 50 } });
  appendFileSync(join(RUN, "chat.jsonl"), personLine("Is anything planned for spring?"));
  const code = await exitOf(going, 120);
  const end = ended();
  await control({ clear: true });
  const repliesBefore = replies().length;
  const readingsBefore = standin().filter((line) => line.part === "reading").length;
  const again = startRun();
  const recovered = await until(
    () =>
      replies().length > repliesBefore || standin().filter((line) => line.part === "reading").length > readingsBefore,
    120,
  );
  await rested(again, 120);
  const stopped = await pause(again);
  record({
    case: "4b a background part fails at once",
    expected:
      "a first look answered 400 (no wait mends it), and 400 again when asked once more 10 s on: exit 1, ended.json by the work with the error; carried on, the look is made again",
    pass: code === 1 && end?.how === "failed" && end?.by === "work" && recovered && stopped.code === 0,
    evidence: { code, ended: end, recovered, chat: chatCheck(), stopped, said: said().slice(-1500) },
  });
}

/**
 * 4c. OpenRouter's stream faults: the thinker's stream gone silent once (keep-alives alone, a stuck host) is given up
 * at the route's silence limit and sent again after the ladder's first wait, and the message is answered with no pause;
 * a first look's stream failing part-way with a 502 error event is the failure an unstreamed error answer is, ridden
 * out on the ladder and asked again. Then every try of the thinker's silent: five sends (the ladder's short waits, 2, 5
 * and 15 s, then its last, 10 s), then the run ends failed by the thinker; carried on with the switch off, it recovers.
 */
async function streamFaults(): Promise<void> {
  const going = startRun();
  await rested(going);
  const callsBefore = calls().length;
  await control({ fail: { part: "thinker", status: 0, times: 1, as: "silent" } });
  appendFileSync(join(RUN, "chat.jsonl"), personLine("Is the shed locked?"));
  const answered = await until(() => chatCheck().repliesAfterLastPerson === 1, 120);
  await control({ fail: { part: "reading", status: 502, times: 1, as: "error" } });
  appendFileSync(join(RUN, "chat.jsonl"), personLine("And the side gate?"));
  const answered2 = await until(() => chatCheck().repliesAfterLastPerson === 1, 120);
  await rested(going, 120);
  const made = calls().slice(callsBefore);
  const silentWaits = made.filter(
    (line) =>
      String(line.part).startsWith("thinker") &&
      Array.isArray(line.waits) &&
      line.waits.some((one) => String(at(one, "why")).includes("silent")),
  );
  const midError = made.filter((line) => line.part === "reading" && String(line.error ?? "").includes("(502)"));
  const closed = standin().filter((line) => line.closedSilent === true).length;
  const stopped = await pause(going);
  // every try silent: sent again after each of the ladder's short waits and its last, then failed
  const again = startRun();
  await rested(again);
  await control({ fail: { part: "thinker", status: 0, times: 50, as: "silent" } });
  appendFileSync(join(RUN, "chat.jsonl"), personLine("Anything else outside?"));
  const code = await exitOf(again, 120);
  const end = ended();
  const silentTries = standin().filter((line) => line.failedAs === "silent").length;
  const closedAll = standin().filter((line) => line.closedSilent === true).length;
  await control({ clear: true });
  const repliesBefore = replies().length;
  const third = startRun();
  const recovered = await until(() => replies().length > repliesBefore, 120);
  await rested(third, 120);
  const stopped2 = await pause(third);
  record({
    case: "4c OpenRouter's stream faults",
    expected:
      "the thinker's silent stream closed (the stand-in sees its connection go) and sent again after a wait (its line's waits say silent), the message answered; a first look's 502 part-way on its line as the error, asked again, the message answered; every try silent: 5 tries (1 + the waits 2, 5, 15 and 10 s), exit 1 by the thinker; carried on, it recovers",
    pass:
      answered &&
      answered2 &&
      silentWaits.length === 1 &&
      midError.length === 1 &&
      closed >= 1 &&
      stopped.code === 0 &&
      code === 1 &&
      end?.how === "failed" &&
      end?.by === "thinker" &&
      silentTries === 1 + 5 &&
      closedAll >= silentTries - 1 &&
      recovered &&
      stopped2.code === 0,
    evidence: {
      answered,
      answered2,
      silentWaits,
      midError,
      closed,
      stopped,
      code,
      ended: end,
      silentTries,
      closedAll,
      recovered,
      stopped2,
      said: said().slice(-1500),
    },
  });
}

/**
 * 5c. A refusal in a background part (the first look of a chat message), twice: asked once more on the others' model
 * 10 s on, then sent to DeepSeek V4.1 Flash (`modelOf`), and the run goes on without a pause.
 */
async function backgroundRefusal(): Promise<void> {
  const going = startRun();
  await rested(going);
  for (let i = 0; i < 2; i += 1) {
    await control({ refuse: "reading" });
  }
  const callsBefore = calls().length;
  appendFileSync(join(RUN, "chat.jsonl"), personLine("Last one: who looks after the hose?"));
  const answered = await until(() => chatCheck().repliesAfterLastPerson === 1, 120);
  await rested(going, 120);
  const readings = calls()
    .slice(callsBefore)
    .filter((line) => line.part === "reading")
    .map((line) => ({ model: line.model, refused: line.refused ?? null }));
  const stopped = await pause(going);
  record({
    case: "5c a background part refused twice",
    expected:
      "the first look refused on the others' model twice (once more 10 s on), then answered by the DeepSeek fallback; no pause, the message answered; both refusals on the record",
    pass:
      answered &&
      stopped.code === 0 &&
      readings.filter((one) => one.refused !== null).length === 2 &&
      readings.some((one) => one.refused === null && String(one.model).startsWith("deepseek/deepseek-v4.1-flash")),
    evidence: { answered, readings, stopped, ended: ended(), said: said().slice(-1500) },
  });
}

/** 5. A refusal, on the speaker and then on the thinker: exit 3, the refusal recorded; carried on, the step run again. */
async function refusal(part: "speaker" | "thinker"): Promise<void> {
  const going = startRun();
  await rested(going);
  // (twice: a refused call is asked once more 10 s on, and the run pauses on the second refusal)
  // (Claude Code sends a refused request again itself, so each of the two calls meets two)
  for (let n = 0; n < (part === "speaker" && ON_PLAN ? 4 : 2); n += 1) {
    await control({ refuse: part });
  }
  const callsBefore = calls().length;
  appendFileSync(
    join(RUN, "chat.jsonl"),
    personLine(part === "speaker" ? "Thanks. Anything else?" : "One more look at notes.txt, please."),
  );
  const code = await exitOf(going, 90);
  const end = ended();
  const refusedLines = calls()
    .slice(callsBefore)
    .filter((line) => line.refused !== undefined);
  const repliesBefore = replies().length;
  const again = startRun();
  const rerun = await until(() => replies().length > repliesBefore, 120);
  await rested(again, 120);
  const stopped = await pause(again);
  record({
    case: `5 refusal (${part})`,
    expected:
      "refused, and refused again when asked once more 10 s on: exit 3, ended.json paused on a refusal with the provider's words, by the part; both calls are on the record as refused; carried on, the refused step runs again and the message is answered",
    pass:
      code === 3 &&
      end?.how === "paused on a refusal" &&
      end?.by === part &&
      refusedLines.length === 2 &&
      rerun &&
      stopped.code === 0,
    evidence: { code, ended: end, refusedLines, rerun, chat: chatCheck(), stopped, said: said().slice(-1500) },
  });
}

/** 6. The starter going away: a small parent starts the run and exits; the run pauses itself and says why. */
async function starterGone(): Promise<void> {
  const log = join(RUN, "process.log");
  appendFileSync(log, `\n--- started by the rehearsal ${new Date().toISOString()} (from a parent that leaves)\n`);
  const parentCode = [
    `const child = Bun.spawn(${JSON.stringify([process.execPath, "--no-env-file", join(REPO, TREE, "run.ts"), RUN])}, {`,
    `  cwd: ${JSON.stringify(REPO)}, env: { ...${JSON.stringify(runEnv(0))}, HARNESS_RUN_STARTER: String(process.pid) },`,
    `  stdin: "ignore", stdout: require("node:fs").openSync(${JSON.stringify(log)}, "a"), stderr: require("node:fs").openSync(${JSON.stringify(log)}, "a") });`,
    "child.unref();",
    "console.log(child.pid);",
    // (it leaves once told, by its input closing: once the run is at rest)
    "await new Response(Bun.stdin.stream()).text();",
    "process.exit(0);",
  ].join("\n");
  const parent = Bun.spawn([process.execPath, "-e", parentCode], { stdin: "pipe", stdout: "pipe", stderr: "inherit" });
  const first = await parent.stdout.getReader().read();
  const pid = Number(new TextDecoder().decode(first.value).trim().split("\n")[0]);
  const startedRest = await rested({ child: { pid } });
  parent.stdin.end();
  await parent.exited;
  const leftAt = Date.now();
  const alive = (): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const gone = await until(() => !alive(), 60);
  const end = ended();
  record({
    case: "6 starter gone",
    expected:
      "the run pauses itself within a few seconds of its starter leaving, ended.json saying its starter was gone",
    pass: startedRest && gone && end?.how === "paused as asked" && String(end?.why).includes("starter was gone"),
    evidence: {
      pid,
      startedRest,
      gone,
      secondsAfterParentLeft: (Date.now() - leftAt) / 1000,
      ended: end,
      saved: existsSync(join(RUN, "saved.json")),
      said: said().slice(-800),
    },
  });
}

/** From the run's `saved.json`: the last closed block, the live block (its id and how many items it holds), the checkpoint under way. */
function savedNow(): Record<string, unknown> {
  const file = join(RUN, "saved.json");
  if (!existsSync(file)) {
    return {};
  }
  const saved: unknown = JSON.parse(readFileSync(file, "utf8"));
  const thinker = at(saved, "thinker");
  const closed = at(thinker, "closed");
  const last = Array.isArray(closed) ? at(closed.at(-1), "id") : undefined;
  const live = at(thinker, "live");
  const items = at(live, "items");
  return {
    lastClosed: last ?? null,
    liveId: at(live, "id") ?? null,
    liveItems: Array.isArray(items) ? items.length : null,
    checkpointing: at(thinker, "checkpointing") ?? null,
  };
}

/** A field of a JSON value, where it is an object holding it. */
function at(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))[key]
    : undefined;
}

/** The stand-in's requests of these parts (an answer marked `late` is not one), from `from` on. */
const asked = (parts: readonly string[], from = 0): Record<string, unknown>[] =>
  standin()
    .slice(from)
    .filter((line) => parts.includes(String(line.part)) && line.late !== true);

/**
 * 8. A pause landing inside a checkpoint: the stand-in answers the thinker's next pause slowly; messages are sent until
 * a checkpoint asks it, and the run is paused while it is in flight. Carried on, the checkpoint goes on from where it
 * stopped: no cutter, hold read or pause asked again before the thinker's next step.
 */
async function pauseInCheckpoint(): Promise<void> {
  await control({ slow: HELD, part: "thinker-pause" });
  const going = startRun();
  await rested(going);
  const marker = standin().length;
  const slowSeen = (): boolean =>
    standin()
      .slice(marker)
      .some((line) => line.part === "thinker-pause" && line.slow !== undefined);
  for (let n = 1; n <= 8 && !slowSeen(); n += 1) {
    appendFileSync(join(RUN, "chat.jsonl"), personLine(`Anything new about the garden (${n})?`));
    await until(() => slowSeen() || chatCheck().repliesAfterLastPerson === 1, 120);
    // (the reply can be seen a moment before the checkpoint's slow call is asked: the wait for rest ends at that call
    // too, or it would sit through the very checkpoint the pause is meant to land in)
    await rested(going, 60, slowSeen);
  }
  const inFlight = slowSeen();
  const at = standin().length;
  const stopped = await pause(going, 90, true);
  const saved = savedNow();
  const again = startRun();
  // (a cut due at a rest is made before the rest, so the checkpoint paused here was not brought on by
  // a waiting message: carried on, it finishes and the thinker rests. A message is sent for its next step.)
  await rested(again, 60);
  appendFileSync(join(RUN, "chat.jsonl"), personLine("And after the pause?"));
  const stepped = await until(() => asked(["thinker"], at).length > 0, 120);
  await rested(again, 120);
  const stopped2 = await pause(again);
  const checkpointParts = ["cutter", "hold", "thinker-pause", "thinker-cleanup", "thinker"];
  const afterPause = asked(checkpointParts, at).map((line) => String(line.part));
  const beforeStep = afterPause.slice(0, Math.max(0, afterPause.indexOf("thinker")));
  const state = await control({});
  record({
    case: "8 pause inside a checkpoint",
    expected:
      "SIGTERM while the checkpoint's pause is in flight: it finishes (the stop waits for it), exit 0, saved with the checkpoint under way; carried on, no cutter, hold read or pause asked again before the thinker's next step",
    pass:
      inFlight &&
      stopped.code === 0 &&
      stopped.waited &&
      stepped &&
      !beforeStep.some((part) => part === "cutter" || part === "hold" || part === "thinker-pause") &&
      stopped2.code === 0,
    evidence: {
      inFlight,
      stopped,
      saved,
      afterPauseInOrder: afterPause.slice(0, 12),
      beforeThinkerStep: beforeStep,
      asked: state.asked,
      repeats: state.repeats,
      stopped2,
      said: said().slice(-1000),
    },
  });
}

// -- 9. what Record is shown is what the thinker was sent ------------------------------------------------------------------

/** A request a model was sent, as the run kept it (`calls/`): each message's role and words, and the tools. */
type Sent = { messages: { role: string; content: unknown }[]; tools: unknown };

/** Each kept model call of a part, in the order made, with what it was sent. */
function sentOf(part: string): { kept: string; sent: Sent }[] {
  return calls().flatMap((line) => {
    if (line.part !== part || typeof line.kept !== "string") {
      return [];
    }
    const kept = line.kept;
    const parsed: unknown = JSON.parse(new TextDecoder().decode(Bun.gunzipSync(readFileSync(join(RUN, kept)))));
    const sent =
      typeof parsed === "object" && parsed !== null && "sent" in parsed && typeof parsed.sent === "object"
        ? (parsed.sent as Sent) // cast: the kept call's own shape (`src/log/log.ts`)
        : null;
    return sent === null ? [] : [{ kept, sent }];
  });
}

const textsOf = (sent: Sent): string[] =>
  sent.messages.flatMap((one) => (typeof one.content === "string" ? [one.content] : []));

/** The top-level elements `<tag ...>...</tag>` (or `<tag .../>`) of a text, an element of the same tag inside counted. */
function elementsOf(text: string, tag: string): string[] {
  const out: string[] = [];
  const open = new RegExp(`<${tag}[\\s>/]`, "g");
  const close = `</${tag}>`;
  let from = 0;
  for (;;) {
    open.lastIndex = from;
    const start = open.exec(text)?.index;
    if (start === undefined) {
      return out;
    }
    const gt = text.indexOf(">", start);
    if (text[gt - 1] === "/") {
      out.push(text.slice(start, gt + 1));
      from = gt + 1;
      continue;
    }
    let depth = 1;
    let at = gt + 1;
    while (depth > 0) {
      open.lastIndex = at;
      const inner = open.exec(text)?.index;
      const end = text.indexOf(close, at);
      if (end < 0) {
        break;
      }
      if (inner !== undefined && inner < end) {
        const g = text.indexOf(">", inner);
        depth += text[g - 1] === "/" ? 0 : 1;
        at = g + 1;
      } else {
        depth -= 1;
        at = end + close.length;
      }
    }
    out.push(text.slice(start, at));
    from = at;
  }
}

/** A learning step's element with `handle` read as `id`, and the recent history's `handles` as `ids` (the one renaming
 * its view makes on purpose). */
const asIds = (text: string): string =>
  text.replace(/(<[a-z_]+) handle="/g, '$1 id="').replace(/(<(?:recent_history|stretch)) handles="/g, '$1 ids="');
/** The runs of regions as the thinker is shown them, their entries flat: learning is shown each region's in its own
 * `<memory>`, on purpose (`apart`, `src/shared/context/render.ts`). A region shown by its summary or gist, or that has
 * lost entries, keeps its element for the thinker too. */
const asFlat = (text: string): string =>
  text.replace(/<(stretch|recent_history) [^>]*>[\s\S]*?\n<\/\1>/g, (run) =>
    run
      .replace(/^<memory [^>]*\/>\n/gm, "")
      .replace(/^<memory [^>]*[^/]>\n([\s\S]*?)^<\/memory>\n/gm, (whole, inside: string) =>
        /^<(?:summary|gist|no_longer_in_memory)>/m.test(inside) ? whole : inside,
      ),
  );
const idOf = (text: string): string | null => /^<[a-z_]+[^>]*?\sid="([A-Z]+\d+)"/.exec(text)?.[1] ?? null;

/** A request's memory texts in the order sent: `<sources>`, then each memory view and the recent history, as the
 * system messages carry them (the kept request does not say which system message is a view's, and
 * a notice holds none). */
function sentMemoryTexts(sent: Sent): { sources: string | null; texts: string[] } {
  const all = sent.messages
    .filter((one) => one.role === "system" && typeof one.content === "string")
    .map((one) => String(one.content))
    .join("\n");
  return {
    sources: /^<sources>(?!`)[\s\S]*?<\/sources>/m.exec(all)?.[0] ?? null,
    texts: [...all.matchAll(MEMORY_TEXTS)].map(([one]) => one),
  };
}

/** A memory text of a request: a `<memories>` block, or the recent history. */
const MEMORY_TEXTS = /<memories(?: [^>]*)?>[\s\S]*?\n<\/memories>|<recent_history[\s\S]*?<\/recent_history>/g;

/**
 * Record against the request the thinker made its region's last reply from: its `<memories>` begins with every memory
 * text of that request, word for word and in the same order, `handle` read as `id`, and its `<sources>` is that
 * request's; what follows them (the recent history's regions as memories, what learning wrote) is Record's own and set
 * aside. And every message and source a call brought in its work that the thinker was sent an element of (by its id) is
 * word for word one the thinker was sent before it.
 */
function recordAgainstThinker(): {
  looks: number;
  checked: number;
  unmatched: number;
  differ: string[];
} {
  const instructions = readFileSync(join(REPO, "src", "learning", "instructions", "record-jotting.md"), "utf8")
    .replace(/\r\n?/g, "\n")
    .replace(/\n$/, "");
  const order = calls().flatMap((line) => (typeof line.kept === "string" ? [line.kept] : []));
  const thinker = sentOf("thinker");
  const records = sentOf("learning").filter(
    ({ sent }) => sent.messages.length === 2 && sent.messages[0]?.content === instructions,
  );
  let checked = 0;
  let unmatched = 0;
  const differ: string[] = [];
  for (const { kept, sent } of records) {
    const before = thinker.filter((one) => order.indexOf(one.kept) < order.indexOf(kept));
    const view = String(sent.messages[1]?.content ?? "");
    // the request the last reply of the region it was made for came of
    const behind = ran().replyBehind(kept);
    const producer = thinker.find((one) => one.kept === behind);
    if (producer === undefined) {
      unmatched += 1;
    } else {
      const theirs = sentMemoryTexts(producer.sent);
      // (Record is shown the thinker's own blocks, each where it came: all of them are its memory texts)
      const memories =
        // (less what a `recall` brought back, drawn inside its call: that is a tool's result,
        // and the thinker's memory texts are read from what the harness sent it as its own)
        asIds(view.replace(/(<call [^>]*>)<memories(?: [^>]*)?>[\s\S]*?\n<\/memories>/g, "$1"));
      const mine = [...memories.matchAll(MEMORY_TEXTS)].map(([one]) => asFlat(one));
      const sources = /^<sources>(?!`)[\s\S]*?<\/sources>/m.exec(view)?.[0];
      checked += 1;
      if (mine.length !== theirs.texts.length || mine.some((one, n) => one !== theirs.texts[n])) {
        const n = mine.findIndex((one, k) => one !== theirs.texts[k]);
        differ.push(
          `${kept} (from ${producer.kept}): memory texts ${mine.length} against ${theirs.texts.length}, first differing ${n}: ${(mine[n] ?? "").slice(0, 200)}`,
        );
      }
      if ((sources === undefined ? null : asIds(sources)) !== theirs.sources) {
        differ.push(`${kept} (from ${producer.kept}): <sources> not as that request carried it`);
      }
    }
    const corpus = before.flatMap((one) => textsOf(one.sent)).join("\n");
    const work = /<work>[\s\S]*/.exec(view)?.[0] ?? "";
    const theirs = new Map<string, string[]>();
    const look = (tag: string, element: string): void => {
      const mine = asIds(element);
      const id = idOf(mine);
      const all = theirs.get(tag) ?? elementsOf(corpus, tag);
      theirs.set(tag, all);
      if (id === null || !all.some((one) => idOf(one) === id)) {
        return;
      }
      if (!corpus.includes(mine)) {
        differ.push(`${kept}: ${mine.slice(0, 300)}`);
      }
    };
    for (const tag of ["file", "result"]) {
      for (const element of elementsOf(work, tag).filter((one) =>
        new RegExp(`^<${tag} (handle|id)="S\\d+"`).test(one),
      )) {
        look(tag, element);
      }
    }
    for (const element of elementsOf(work, "message")) {
      look("message", element);
    }
  }
  return { looks: records.length, checked, unmatched, differ };
}

/**
 * Each of the thinker's requests is the one before with messages added at its end, its tools the same, but at a
 * checkpoint (the system message drawn again) and where the request before was a pause's or a clean-up's, whose note
 * and rounds are asked on the plain request and never kept.
 */
function thinkerAppendOnly(): { compared: number; checkpoints: number; faults: string[] } {
  const thinker = sentOf("thinker");
  const faults: string[] = [];
  let compared = 0;
  let checkpoints = 0;
  for (const [at, now] of thinker.entries()) {
    const was = thinker[at - 1];
    if (was === undefined) {
      continue;
    }
    compared += 1;
    const mine = now.sent.messages.map((one) => JSON.stringify(one));
    const noted = was.sent.messages.findIndex((one) => one.role === "user");
    const before = was.sent.messages.slice(0, noted < 0 ? undefined : noted).map((one) => JSON.stringify(one));
    if (mine[0] !== before[0]) {
      checkpoints += 1;
      continue;
    }
    if (JSON.stringify(now.sent.tools) !== JSON.stringify(was.sent.tools)) {
      faults.push(`${now.kept} after ${was.kept}: the tools changed`);
    }
    const moved = before.findIndex((one, k) => mine[k] !== one);
    if (moved !== -1) {
      faults.push(`${now.kept} after ${was.kept}: message ${moved + 1} of ${before.length} changed or went`);
    }
  }
  return { compared, checkpoints, faults };
}

/** 9. After the run: what Record was shown of the thinker's work and memories is the thinker's own text, and the
 * thinker's requests only grew between checkpoints. */
function asTheThinkerSaw(): void {
  const shown = recordAgainstThinker();
  const thinker = thinkerAppendOnly();
  record({
    case: "9 Record shown what the thinker saw",
    expected:
      "Record's <memories> begins with every memory text of the request its region's last reply was made from, word for word and in order (handle for id), its <sources> that request's; every message and source a call brought in its work as the thinker was sent it; each thinker request the one before with messages added at its end, but at a checkpoint or after a pause's or clean-up's note",
    pass:
      shown.looks > 0 &&
      shown.checked === shown.looks &&
      shown.differ.length === 0 &&
      thinker.compared > 0 &&
      thinker.faults.length === 0,
    evidence: { record: { ...shown, differ: shown.differ.slice(0, 12) }, thinker },
  });
}

// -- 10 to 15. the store's wider parts: groupings, Link's kinds, the dreamer's acts, and the chat carried on after ---------

/** A read of the run's store, read only (null: no store yet). */
function inStore<T>(read: (db: Database) => T): T | null {
  const file = join(RUN, "memory", "store.sqlite");
  if (!existsSync(file)) {
    return null;
  }
  const db = new Database(file, { readonly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

/** Rows of one statement on the run's store. */
const rowsOf = <T>(sql: string, ...params: (string | number)[]): T[] =>
  inStore((db) => db.query(sql).all(...params) as T[]) ?? []; // cast: the statement's own columns

/** The kinds of the dreamer's events its acts write (the log's own words). */
const DREAMER_ACT_EVENTS = ["faded", "tied", "made", "memories merged", "memory deleted"];

/** When the dreamer's last act was written (seconds), from the store's log; null: none yet. */
function lastActAt(): number | null {
  const [row] = rowsOf<{ at: number | null }>(
    `SELECT max(at) AS at FROM events WHERE actor = 'dreamer' AND kind IN (${DREAMER_ACT_EVENTS.map(() => "?").join(", ")})`,
    ...DREAMER_ACT_EVENTS,
  );
  return row?.at ?? null;
}

const after = (all: Record<string, unknown>[], t: number): Record<string, unknown>[] =>
  all.filter((line) => Number(line.at) > t);

/** When the merges' looks had acted (case 10's last act): what case 14 counts from. Null: not reached. */
let mergesDoneAt: number | null = null;

/**
 * Messages sent, one at a time, until `done` holds, the run ends, or `most` are sent: each once the one before is
 * answered and the run is at rest, or (`atRest` false: case 16, where learning is kept slow so regions pile up behind
 * it) once it is answered alone. -> how many were sent, and the run's exit code where it ended.
 */
async function sendUntil(
  going: Going,
  done: () => Promise<boolean>,
  most: number,
  from: number,
  atRest = true,
): Promise<{ sent: number; exited: number | null }> {
  let exited: number | null = null;
  void going.exited.then((code) => {
    exited = code;
  });
  let sent = 0;
  while (sent < most && exited === null && !(await done())) {
    sent += 1;
    appendFileSync(join(RUN, "chat.jsonl"), personLine(`What else is there about the garden (${from + sent})?`));
    await until(() => chatCheck().repliesAfterLastPerson === 1 || exited !== null, 120);
    if (atRest && exited === null) {
      await rested(going);
    }
  }
  if (atRest && exited === null) {
    await rested(going);
  }
  return { sent, exited };
}

/** The regions learned and views drawn after a moment (seconds). */
const since = (t: number | null): { regions: number; views: number } =>
  t === null
    ? { regions: 0, views: 0 }
    : { regions: after(ran().learned(), t).length, views: after(ran().views(), t).length };

/**
 * 10. The dreamer acting: the stand-in's dreamer told to act, its first two looks only (`{"dreamer": "act", "up_to":
 * 2}`: in the first a fade, a forgetting, a link between memories, a memory of its own and a merge of the two regions
 * before the newest; in the second a memory of its own merged with a region, which makes a memory that is no region),
 * and messages sent until both have acted and, after the last act, at least two more regions were learned and two more
 * views drawn. 10b, in the same run: its third look let act (a region deleted), and messages sent until two more
 * regions and views follow that too.
 */
async function dreamerActs(): Promise<void> {
  await control({ dreamer: "act", up_to: 1 });
  const going = startRun();
  await rested(going);
  const stage = async (): Promise<number> => Number((await control({})).dreamerStage);
  // (one act a look, the next let act once the look the first acted in has left its mark: a look's areas are looked
  // at at the same time, and of two acts on the same memories the one that lands second is dropped, as it should be)
  const looksMade = (): number =>
    rowsOf<{ n: number }>(
      "SELECT count(*) AS n FROM events WHERE actor = 'dreamer' AND kind = 'look marked' AND json_extract(note, '$.look') IS NOT NULL",
    )[0]?.n ?? 0;
  let actedAt: number | null = null;
  const first = await sendUntil(
    going,
    async () => {
      if (actedAt === null && (await stage()) >= 1) {
        actedAt = looksMade();
      }
      return actedAt !== null && looksMade() > actedAt;
    },
    40,
    0,
  );
  await control({ dreamer: "act", up_to: 2 });
  const carriedOn = (): boolean => {
    const now = since(lastActAt());
    return now.regions >= 2 && now.views >= 2;
  };
  const merges = await sendUntil(going, async () => (await stage()) >= 2 && carriedOn(), 40, first.sent);
  const mergesStage = await stage();
  const mergesAt = lastActAt();
  const mergedThen = since(mergesAt);
  const merged = mergesStage >= 2 && carriedOn() && merges.exited === null;
  if (merged) {
    mergesDoneAt = mergesAt;
  }
  record({
    case: "10 the dreamer merges, and the chat carries on",
    expected:
      "the dreamer's first two acting looks act (a fade, a forgetting, a link, a merge of regions next to each other; a memory of its own merged with a region); after the last act at least two more regions are learned and two more views drawn; the run still going",
    pass: merged,
    evidence: {
      sent: merges.sent,
      stages: mergesStage,
      lastActAt: mergesAt,
      after: mergedThen,
      exited: merges.exited,
      ended: merges.exited === null ? null : ended(),
    },
  });

  // 10b: the deletion
  await control({ dreamer: "act", up_to: DREAMER_STAGES });
  const deletion = merged
    ? await sendUntil(going, async () => (await stage()) >= DREAMER_STAGES && carriedOn(), 40, merges.sent)
    : { sent: 0, exited: merges.exited };
  const stages = await stage();
  const t = lastActAt();
  const stopped =
    deletion.exited === null && merges.exited === null
      ? await pause(going)
      : { code: deletion.exited ?? merges.exited, seconds: 0 };
  await control({ dreamer: "rest" });
  record({
    case: "10b the dreamer deletes a region, and the chat carries on",
    expected:
      "the dreamer's third acting look deletes a region; after it at least two more regions are learned and two more views drawn; SIGTERM: exit 0",
    pass: merged && stages >= DREAMER_STAGES && carriedOn() && stopped.code === 0,
    evidence: {
      sent: deletion.sent,
      stages,
      lastActAt: t,
      after: since(t),
      dreamerCalls: callsByPart().dreamer ?? 0,
      stopped,
      ended: ended(),
      said: said().slice(-1500),
    },
  });
}

/** The dreamer's `looked over` notes, each with its look (the note's `sleep`), in the order written. */
const lookedNotes = (): Record<string, unknown>[] =>
  rowsOf<{ note: string }>("SELECT note FROM events WHERE actor = 'dreamer' AND kind = 'looked over' ORDER BY id").map(
    (row) => JSON.parse(row.note) as Record<string, unknown>, // cast: our own note
  );

/** The dreamer's finished looks' marks' notes, in the order written (a start mark has no look). */
const markNotes = (): Record<string, unknown>[] => {
  const marked = (kind: string): Record<string, unknown>[] =>
    rowsOf<{ note: string }>(
      "SELECT note FROM events WHERE actor = 'dreamer' AND kind = ? AND json_extract(note, '$.look') IS NOT NULL ORDER BY id",
      kind,
    ).map((row) => JSON.parse(row.note) as Record<string, unknown>); // cast: our own note
  // (a look's follow-up is made apart, with a mark of its own)
  const followed = new Map(marked("follow-up marked").map((note) => [note.look, note]));
  return marked("look marked").map((note) =>
    followed.has(note.look)
      ? { ...note, follow_ups: { ...Object(note.follow_ups), looked: followed.get(note.look)?.looked } }
      : note,
  );
};

const listOf = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((one): one is Record<string, unknown> => typeof one === "object" && one !== null)
    : [];

/**
 * 10c. The dreamer's follow-ups: the stand-in's dreamer, asked at an area's end for a proposal for one further pass,
 * answers the first time with a proposal (a code fence around JSON: its area's first memory and prose) and the next
 * with plain words that are no proposal (`{"dreamer_answers": ["propose", "unreadable"]}`), and `done` after; messages
 * sent until a look has marked a follow-up area looked over and an unreadable answer is on the record. Then, from the
 * store: the proposal by the store's ids; the follow-up area, in the same look, numbered after the pass's areas and
 * naming the area that proposed; the look's mark counting it; the unreadable answer kept with its text; an area that
 * answered `done` and a look whose mark counts no proposal; and the follow-up area's request, shown the proposal.
 */
async function dreamerFollowUps(): Promise<void> {
  await control({ dreamer_answers: ["propose", "unreadable"] });
  const going = startRun();
  await rested(going);
  const answerOf = (note: Record<string, unknown>): unknown => at(note.proposal, "outcome");
  const followed = (): Record<string, unknown> | undefined =>
    markNotes().find((mark) => Number(at(mark.follow_ups, "looked") ?? 0) > 0);
  const unreadSeen = (): boolean => lookedNotes().some((note) => answerOf(note) === "unread");
  const sent = await sendUntil(going, async () => followed() !== undefined && unreadSeen(), 40, 100);
  const stopped = sent.exited === null ? await pause(going) : { code: sent.exited, seconds: 0 };
  await control({ dreamer_answers: [] });
  const mark = followed();
  const look = mark?.look;
  const notes = lookedNotes().filter((note) => note.sleep === look);
  const proposing = notes.find((note) => answerOf(note) === "proposed");
  const following = notes.filter((note) => note.follow_up !== undefined);
  const proposedBy = listOf(at(following[0]?.follow_up, "proposed_by"))[0];
  const passAreas = Math.max(
    0,
    ...notes.filter((note) => note.follow_up === undefined).map((note) => Number(note.area)),
  );
  const unread = lookedNotes().find((note) => answerOf(note) === "unread");
  const done = lookedNotes().some((note) => answerOf(note) === "done");
  const markNothing = markNotes().some((one) => Number(at(one.follow_ups, "proposed") ?? -1) === 0);
  const memories = at(proposing?.proposal, "memories");
  const pass =
    mark !== undefined &&
    Array.isArray(memories) &&
    memories.length === 1 &&
    typeof at(proposing?.proposal, "prose") === "string" &&
    following.length > 0 &&
    proposedBy?.area === proposing?.area &&
    following.every((note) => Number(note.area) > passAreas) &&
    at(unread?.proposal, "reply") === DREAMER_UNREADABLE &&
    done &&
    markNothing &&
    stopped.code === 0;
  record({
    case: "10c the dreamer proposes a further pass, and that part is gathered and looked over",
    expected:
      "an area's proposal kept by the store's ids; a follow-up area of the same look, numbered after the pass's areas, names it and is looked over; the mark counts one proposed and one looked at; an unreadable answer kept as no proposal with its text; an area that answered done and a look with no proposal; SIGTERM: exit 0",
    pass,
    evidence: {
      sent: sent.sent,
      mark: mark?.follow_ups ?? null,
      proposal: proposing?.proposal ?? null,
      proposingArea: proposing?.area ?? null,
      followUpAreas: following.map((note) => ({
        area: note.area,
        memory: note.memory,
        roots: note.area_roots,
        memories: note.area_memories,
        tokens: note.area_tokens,
      })),
      passAreas,
      unread: unread?.proposal ?? null,
      done,
      markNothing,
      stopped,
    },
  });
}

/**
 * The looks against the records and the cuts, since `from`. A cut's window runs from the thinker's wait for learning to
 * the end of the checkpoint it is in (its view made); a write of the look's (`landing`, from reaching the gate to
 * written) must not end inside one, but where the thinker is waiting on the look itself (`wait for the dreamer`), when
 * the gate is open to it. Found: each look open across a record that ended and the start of a cut's window (`across`);
 * each landing that reached the gate inside a window and was written only after the window closed or once the thinker
 * waited on the look (`held`); and each landing written inside a window otherwise (`inside`).
 */
function looksAgainstCuts(from: number): {
  across: Record<string, unknown>[];
  held: Record<string, unknown>[];
  inside: Record<string, unknown>[];
  looks: number;
  windows: number;
  landings: number;
} {
  const { cut, wait: waits, onLook, look: looks, region: records, landing } = ran().spans(from);
  const windows = waits.flatMap((wait) => {
    const checkpoint = cut.find(
      (one) => one.began <= wait.began && one.ended !== null && one.ended >= (wait.ended ?? Number.POSITIVE_INFINITY),
    );
    return checkpoint?.ended == null ? [] : [{ from: wait.began, to: checkpoint.ended, block: wait.block }];
  });
  const landings = landing.filter((one) => one.ended !== null);
  const inWindow = (t: number) => windows.find((one) => one.from < t && t < one.to);
  // (written while the thinker waited on the look itself, the gate open to it)
  const lookedFor = (t: number): boolean => onLook.some((wait) => wait.began <= t && t <= (wait.ended ?? 0));
  const inside = landings.flatMap((one) => {
    const window = inWindow(one.ended ?? 0);
    return window === undefined || lookedFor(one.ended ?? 0) ? [] : [{ written: one.ended, window }];
  });
  const held = landings.flatMap((one) => {
    const window = inWindow(one.began);
    const written = one.ended ?? 0;
    return window !== undefined && (written >= window.to || lookedFor(written))
      ? [{ reached: one.began, written, window, lookedFor: lookedFor(written) }]
      : [];
  });
  const across = looks.flatMap((look) => {
    const within = (t: number | null) => t !== null && look.began < t && t < (look.ended ?? 0);
    const written = records.filter((one) => within(one.ended)).length;
    const cuts = windows.filter((one) => within(one.from)).length;
    return written > 0 && cuts > 0 ? [{ began: look.began, ended: look.ended, records: written, cuts }] : [];
  });
  return { across, held, inside, looks: looks.length, windows: windows.length, landings: landings.length };
}

/**
 * 16. The look beside the work, and its gate at a cut: learning made slow (each of the next records answers late), so
 * the thinker's cuts wait on it, and the dreamer's calls made slow, so a look runs on across records and cuts; messages
 * sent until a look was open across a record and a cut and a write of the look's reached the gate during a cut.
 * Expected: such a look; such a write held until the cut's view was made; no write of a look's made between a cut's
 * wait beginning and its view made.
 */
async function lookAfterWait(): Promise<void> {
  const from = Date.now() / 1000;
  await control({ slow: 2, part: "record", times: 40 });
  // (3 s a call: a look begins as a cut's view is made and the next cut's wait begins 2 to 3 s on, so a look must last
  // longer than that to be open across it)
  await control({ slow: 3, part: "dreamer", times: 60 });
  const going = startRun();
  await rested(going);
  const sent = await sendUntil(
    going,
    async () => {
      const now = looksAgainstCuts(from);
      return now.across.length > 0 && now.held.length > 0;
    },
    30,
    300,
    false,
  );
  const stopped = sent.exited === null ? await pause(going) : { code: sent.exited, seconds: 0 };
  await control({ clear: true });
  const found = looksAgainstCuts(from);
  record({
    case: "16 a look runs beside the work, and lands nothing between a cut's wait and its view",
    expected:
      "with learning and the dreamer slow, a look open across a record and a cut; a write of the look's that reached the gate while the thinker waited at a cut written only once the cut's view was made; no write of a look's made between a cut's wait beginning and its view made; SIGTERM: exit 0",
    pass: found.across.length > 0 && found.held.length > 0 && found.inside.length === 0 && stopped.code === 0,
    evidence: { sent: sent.sent, ...found, stopped },
  });
}

/** 11. Reinforce's groupings in the store: one with entries and one with a memory in it, each learned in its region. */
function groupings(): void {
  const all = rowsOf<{ id: string; entries: number; memories: number; inRegion: number; ownRegion: number }>(
    `SELECT g.id,
        (SELECT count(*) FROM ${LINKS} l WHERE l.from_id = g.id AND l.residence = 1 AND l.forgetting IS NULL) AS entries,
        (SELECT count(*) FROM ${LINKS} l WHERE l.kind = 'grouped' AND (l.from_id = g.id OR l.to_id = g.id)
          AND l.forgetting IS NULL) AS memories,
        (SELECT count(*) FROM ${LINKS} l JOIN memories r ON r.id = l.to_id AND r.experience = 1
          WHERE l.kind = 'learned in' AND l.from_id = g.id AND l.forgetting IS NULL) AS inRegion,
        (SELECT count(*) FROM ${LINKS} l JOIN ${LINKS} h ON h.from_id = g.id AND h.residence = 1
          JOIN ${LINKS} e ON e.kind = 'learned in' AND e.from_id = h.to_id AND e.to_id = l.to_id
          WHERE l.kind = 'learned in' AND l.from_id = g.id AND l.forgetting IS NULL) AS ownRegion
      FROM memories g WHERE g.visible = 0 AND json_extract(g.attributes, '$.kind') = 'grouping'`,
  );
  const withEntries = all.filter((g) => g.entries > 0 && g.inRegion > 0 && g.ownRegion > 0);
  const withMemory = all.filter((g) => g.memories > 0 && g.inRegion > 0 && g.ownRegion > 0);
  record({
    case: "11 groupings",
    expected:
      "the store holds at least one grouping (a memory not visible, kind grouping) with entries and one with a memory in it, each `learned in` the region that learned its entries",
    pass: withEntries.length > 0 && withMemory.length > 0,
    evidence: {
      groupings: all.length,
      withEntriesInTheirRegion: withEntries.length,
      withAMemoryInTheirRegion: withMemory.length,
      notInARegion: all.filter((g) => g.inRegion === 0).length,
    },
  });
}

/** Link's kinds, as the store names them (`echo`: a repeat, which is counted and is no link). */
const LINK_KINDS = [
  "adds_to",
  "echo",
  "changed_by",
  "settled_by",
  "continues",
  "differs",
  "exception_to",
  "linked_from",
];

/** 12. Link's links in the store: five of its kinds or more, one entry to entry, one entry to memory, and a repeat
 * counted on the entry it repeats, none filed. */
function linksKinds(): void {
  const byKind = rowsOf<{ kind: string; ends: string; n: number }>(
    `SELECT kind, from_is || '-' || to_is AS ends, count(*) AS n FROM ${LINKS}
      WHERE created_by = 'link' AND kind <> 'holds' GROUP BY kind, ends ORDER BY kind, ends`,
  );
  const [repeats] = rowsOf<{ n: number }>(
    "SELECT COALESCE(sum(json_extract(attributes, '$.repeated')), 0) AS n FROM entries",
  );
  const [filed] = rowsOf<{ n: number }>(
    `SELECT count(*) AS n FROM ${LINKS} WHERE residence = 1
      AND COALESCE(json_extract(attributes, '$.repeat_of'), '') <> ''`,
  );
  const [memberships] = rowsOf<{ n: number }>(
    `SELECT count(*) AS n FROM ${LINKS} WHERE created_by = 'link' AND residence = 1`,
  );
  const onEvents = rowsOf<{ kind: string; n: number }>(
    `SELECT json_extract(note, '$.kind') AS kind, count(*) AS n FROM events WHERE kind = 'linked' AND actor = 'link'
      GROUP BY 1 ORDER BY 1`,
  );
  const kinds = new Set([
    ...byKind.map((one) => one.kind).filter((kind) => LINK_KINDS.includes(kind)),
    ...((repeats?.n ?? 0) > 0 ? ["echo"] : []),
  ]);
  const entryToEntry = byKind.filter((one) => one.ends === "entry-entry").reduce((n, one) => n + one.n, 0);
  const entryToMemory = byKind
    .filter((one) => one.ends === "entry-memory" || one.ends === "memory-entry")
    .reduce((n, one) => n + one.n, 0);
  record({
    case: "12 Link's kinds",
    expected:
      "links Link wrote of at least five of its kinds, at least one entry to entry, one between an entry and a memory, and a repeat (`echo`: counted on the entry it repeats, `repeated`, and filed in no memory as one)",
    pass: kinds.size >= 5 && entryToEntry > 0 && entryToMemory > 0 && (repeats?.n ?? 0) > 0 && (filed?.n ?? 0) === 0,
    evidence: {
      kinds: [...kinds],
      byKindAndEnds: byKind,
      repeats: repeats?.n ?? 0,
      filedAsRepeats: filed?.n ?? 0,
      memberships: memberships?.n ?? 0,
      linkedEventsByKind: onEvents,
    },
  });
}

/** An event's note, parsed. */
const noteOf = (json: string): Record<string, unknown> => {
  const parsed: unknown = JSON.parse(json);
  return typeof parsed === "object" && parsed !== null ? Object.fromEntries(Object.entries(parsed)) : {};
};

/** A memory row as these checks read it (undefined: gone). */
// (which region it stands for, by its number)
const REGION = "region_number AS first, NULL AS last";
const memoryRow = (id: string): { first: number | null; last: number | null; kind: string } | undefined =>
  rowsOf<{ first: number | null; last: number | null; kind: string }>(
    `SELECT ${REGION}, COALESCE(json_extract(attributes, '$.kind'), '') AS kind FROM memories WHERE id = ?`,
    id,
  )[0];

/** The `next` links the dreamer wrote for a merge or a deletion (its `tied` events' notes), with whether each is in
 * force between two memories still in the store. */
function joinsFor(field: "merged_into" | "deleted", id: string): { link: string; between: string[]; whole: boolean }[] {
  return rowsOf<{ link_id: string; note: string }>(
    "SELECT link_id, note FROM events WHERE actor = 'dreamer' AND kind = 'tied'",
  )
    .filter((one) => {
      const note = noteOf(one.note);
      return note.kind === "next" && note[field] === id;
    })
    .map((one) => {
      const [link] = rowsOf<{ from_id: string; to_id: string; status: string }>(
        `SELECT from_id, to_id, CASE WHEN forgetting IS NULL THEN 'active' ELSE 'snipped' END AS status FROM ${LINKS} WHERE id = ?`,
        one.link_id,
      );
      const between = link === undefined ? [] : [link.from_id, link.to_id];
      return {
        link: one.link_id,
        between,
        whole: link?.status === "active" && between.every((end) => memoryRow(end) !== undefined),
      };
    });
}

/** 13. The dreamer's acts as rows and in the log. */
function dreamerRows(): void {
  const events = rowsOf<{ kind: string; memory_id: string | null; link_id: string | null; note: string }>(
    "SELECT kind, memory_id, link_id, note FROM events WHERE actor = 'dreamer' ORDER BY id",
  );
  // (a mark taken off an entry that had none shows in the log alone; forgetting is the place's `forgetting` set, which
  // each later look counts down)
  const fadedEvents = events.filter((one) => one.kind === "faded").map((one) => noteOf(one.note));
  const unmarked = fadedEvents.some((note) => note.degree === "none");
  const forgottenLinks = events
    .filter((one) => one.kind === "faded" && noteOf(one.note).degree === "forgotten")
    .map((one) => one.link_id);
  const forgotten = rowsOf<{ id: string }>(
    `SELECT id FROM ${LINKS} WHERE residence = 1 AND forgetting IS NOT NULL`,
  ).some((one) => forgottenLinks.includes(one.id));
  const linked = rowsOf<{ id: string }>(
    `SELECT id FROM ${LINKS} WHERE kind = '${LINKED}' AND forgetting IS NULL AND created_by = 'dreamer'`,
  );
  const linkedLogged = events.some(
    (one) => one.kind === "tied" && noteOf(one.note).kind === LINKED && linked.some((l) => l.id === one.link_id),
  );
  const merges = events
    .filter((one) => one.kind === "memories merged")
    .map((one) => {
      const note = noteOf(one.note);
      const id = one.memory_id ?? "";
      const row = memoryRow(id);
      const said = note.stretch as Record<string, number> | undefined; // cast: the note's own
      const stretch = said === undefined ? undefined : { first: said.first_region, last: null };
      const merged = Array.isArray(note.merged) ? note.merged.map(String) : [];
      return {
        id,
        kinds: note.kinds,
        stretch: stretch ?? null,
        row: row ?? null,
        mergedAwayGone: merged.every((one) => memoryRow(one) === undefined),
        joins: joinsFor("merged_into", id),
        // (the `next` links in force at the memory made, to a memory still in the store: a link the regions merged
        // away had is repointed at it, so not every join is the dreamer's own)
        next: rowsOf<{ other: string }>(
          `SELECT CASE WHEN from_id = ?1 THEN to_id ELSE from_id END AS other FROM ${LINKS}
            WHERE kind = 'next' AND forgetting IS NULL AND (from_id = ?1 OR to_id = ?1)`,
          id,
        )
          .map((one) => one.other)
          .filter((other) => memoryRow(other) !== undefined),
      };
    });
  const takenOver = merges.filter(
    (one) =>
      one.stretch !== null &&
      one.row !== null &&
      one.row.first === one.stretch.first &&
      one.row.last === one.stretch.last &&
      one.mergedAwayGone,
  );
  const noRegion = merges.filter(
    (one) =>
      one.stretch === null &&
      one.row !== null &&
      one.row.first === null &&
      one.mergedAwayGone &&
      // (each join made then, kept or since taken on by a later deletion's: the regions either side of it)
      one.next.length >= 2,
  );
  const deletions = events
    .filter((one) => one.kind === "memory deleted")
    .map((one) => {
      const id = one.memory_id ?? "";
      return { id, kind: noteOf(one.note).kind, gone: memoryRow(id) === undefined, joins: joinsFor("deleted", id) };
    });
  const regionDeleted = deletions.filter(
    (one) => one.kind === "experience" && one.gone && one.joins.length > 0 && one.joins.every((join) => join.whole),
  );
  const counts: Record<string, number> = {};
  for (const one of events) {
    counts[one.kind] = (counts[one.kind] ?? 0) + 1;
  }
  record({
    case: "13 the dreamer's acts in the store",
    expected:
      "as rows and in the log: a mark taken off an entry logged, one forgotten (its place's `forgetting` set), a `linked` link between memories; a merge of regions next to each other whose memory took over their stretch; a merge whose memory is no region, joined by `next` to the regions either side; a region deleted, the regions either side joined",
    pass:
      unmarked &&
      forgotten &&
      linked.length > 0 &&
      linkedLogged &&
      takenOver.length > 0 &&
      noRegion.length > 0 &&
      regionDeleted.length > 0,
    evidence: {
      unmarked,
      forgotten,
      linked: linked.length,
      linkedLogged,
      merges,
      takenOver: takenOver.length,
      noRegion: noRegion.length,
      deletions,
      regionDeleted: regionDeleted.length,
      eventsByKind: counts,
    },
  });
}

/** A request the thinker was sent after a moment (seconds), each with its text. */
function thinkerTextsAfter(t: number): string[] {
  const kept = new Set(
    calls()
      .filter((line) => line.part === "thinker" && Number(line.at) > t)
      .map((line) => String(line.kept)),
  );
  return sentOf("thinker")
    .filter((one) => kept.has(one.kept))
    .map((one) => textsOf(one.sent).join("\n"));
}

/**
 * Whether a view's walk passed through a grouping. The run's record says how each memory came (the curator's
 * `MemoryCame`: root, walked and how many steps), not the grouping a walk passed through, so it is replayed: the
 * curator's own walks (`src/curator/walks.ts`) run on the run's store as it ended, from each of that view's roots (its
 * memories that came as roots) alone, and each memory a root's walk brings at fewer steps than the fewest links that
 * reach it from that root without passing through a memory that is not visible was brought through a grouping (passing
 * through one costs no step). One is counted where the view's own record has it walked too. (Each root alone: measured
 * from all a view's roots at once, a grouping's region is nearly always one link from some other root, which hides the
 * walks through groupings.)
 */
async function walkedThroughGroupings(): Promise<{
  views: number;
  replayed: number;
  throughInReplay: number;
  throughAndWalkedInView: {
    block: unknown;
    root: string;
    memory: string;
    steps: number;
    withoutGroupings: number | null;
  }[];
}> {
  const walks = await import(join(REPO, TREE, "curator", "walks.ts"));
  const { Reads } = await import(join(REPO, TREE, "curator", "reads.ts"));
  const file = join(RUN, "memory", "store.sqlite");
  const db = new Database(file, { readonly: true });
  try {
    const visible = new Map(
      db
        .query<{ id: string; visible: number }, []>("SELECT id, visible FROM memories")
        .all()
        .map((one) => [one.id, one.visible === 1]),
    );
    const edges = new Map<string, string[]>();
    const residents = new Map<string, string[]>();
    for (const link of db
      .query<{ from_is: string; from_id: string; to_is: string; to_id: string; residence: number }, []>(
        `SELECT from_is, from_id, to_is, to_id, residence FROM ${LINKS} WHERE walkable = 1 AND forgetting IS NULL`,
      )
      .all()) {
      const [a, b] = [`${link.from_is} ${link.from_id}`, `${link.to_is} ${link.to_id}`];
      edges.set(a, [...(edges.get(a) ?? []), b]);
      edges.set(b, [...(edges.get(b) ?? []), a]);
      if (link.residence === 1) {
        residents.set(link.from_id, [...(residents.get(link.from_id) ?? []), link.to_id]);
      }
    }
    const hidden = (key: string): boolean => key.startsWith("memory ") && visible.get(key.slice(7)) === false;
    const views = ran().views();
    let replayed = 0;
    let throughInReplay = 0;
    const found: {
      block: unknown;
      root: string;
      memory: string;
      steps: number;
      withoutGroupings: number | null;
    }[] = [];
    for (const view of views) {
      const came = Array.isArray(view.came) ? view.came : [];
      const how = (one: unknown, said: string): boolean => at(one, "how") === said;
      const roots = came
        .filter((one) => how(one, "root"))
        .map((one) => String(at(one, "memory")))
        .filter((id) => visible.get(id) === true);
      if (roots.length === 0) {
        continue;
      }
      replayed += 1;
      const walkedInView = new Set(came.filter((one) => how(one, "walked")).map((one) => String(at(one, "memory"))));
      // each root's walk alone: measured against the view's roots together, a grouping's region is nearly always a link
      // from some other root (the regions are tied in a row by `next`), which hides a walk through a grouping
      for (const root of roots) {
        // the fewest links from this root to each thing, never through a memory that is not visible
        const far = new Map<string, number>([[`memory ${root}`, 0]]);
        const queue = [`memory ${root}`];
        for (let i = 0; i < queue.length; i += 1) {
          const key = queue[i] ?? "";
          for (const next of edges.get(key) ?? []) {
            if (!far.has(next) && !hidden(next)) {
              far.set(next, (far.get(key) ?? 0) + 1);
              queue.push(next);
            }
          }
        }
        const withoutGroupings = (memory: string): number | null => {
          const all = [far.get(`memory ${memory}`), ...(residents.get(memory) ?? []).map((e) => far.get(`entry ${e}`))];
          const known = all.filter((one): one is number => one !== undefined);
          return known.length === 0 ? null : Math.min(...known);
        };
        const lists = new Map([["meaning.holds", [{ grain: "memory", id: root, score: 1, rank: 1 }]]]);
        const seed = walks.seedOf(Number(view.block));
        // each memory brought, with why
        type Brought = [string, unknown[]][];
        const brought = [...walks.runWalks(new Reads(db), lists, new Map(), seed)] as Brought; // cast: the walks' own shape
        for (const [memory, why] of brought) {
          const steps = walks.fewestSteps(why) as number | null; // cast: the walks' own
          const without = withoutGroupings(memory);
          if (steps === null || (without !== null && steps >= without)) {
            continue;
          }
          throughInReplay += 1;
          if (walkedInView.has(memory)) {
            found.push({ block: view.block, root, memory, steps, withoutGroupings: without });
          }
        }
      }
    }
    return { views: views.length, replayed, throughInReplay, throughAndWalkedInView: found };
  } finally {
    db.close();
  }
}

/** 14. After the dreamer's merges: more regions learned and views drawn, and a walk through a grouping. */
async function afterActs(): Promise<void> {
  // (from the merges' last act: what followed the deletion is case 10b's)
  const t = mergesDoneAt ?? Number.POSITIVE_INFINITY;
  const regions = after(ran().learned(), t);
  const views = after(ran().views(), t);
  // (the process log since the run's last start, for the record: the earlier cases' failures are on purpose, and an
  // end after the deletion is case 10b's)
  const errors = said()
    .split("\n")
    .filter((line) => /\berror\b|exception|failed/i.test(line));
  const recentAfter = thinkerTextsAfter(t).filter((text) => text.includes("<recent_history")).length;
  const through = await walkedThroughGroupings();
  record({
    case: "14 after the dreamer's merges",
    expected:
      "after the merges' last act (case 10) at least two more regions learned and two more views drawn with the run going on, the thinker sent a recent history; and a memory a view brought by a walk through a grouping (replayed from each of that view's roots alone on the store as it ended: brought at fewer steps than any way round the groupings from that root, and walked in the view's own record)",
    pass: regions.length >= 2 && views.length >= 2 && recentAfter > 0 && through.throughAndWalkedInView.length > 0,
    evidence: {
      lastActAt: t,
      regionsAfter: regions.length,
      viewsAfter: views.map((one) => ({ block: one.block, came: Array.isArray(one.came) ? one.came.length : 0 })),
      recentHistoryRequestsAfter: recentAfter,
      errors: errors.slice(0, 12),
      throughGroupings: { ...through, throughAndWalkedInView: through.throughAndWalkedInView.slice(0, 8) },
    },
  });
}

/** A memory of the store drawn whole, once for each reader it is drawn for: by the reader's name, the drawing. */
type DrawsWhole = (db: Database, id: string) => [reader: string, draw: () => unknown][];

/** As every reader is shown a memory, and with what only the dreamer is given. */
async function drawings(): Promise<DrawsWhole> {
  const { readMemory } = await import(join(REPO, TREE, "store", "read-memory.ts"));
  const { prepareAlone } = await import(join(REPO, TREE, "shared", "context", "prepare.ts"));
  const { renderMemories } = await import(join(REPO, TREE, "shared", "context", "render.ts"));
  const drawnAs = { idName: "handle", apart: true, everyLearnedAt: true, callHandles: false };
  const whole = (db: Database, id: string, dreamer: boolean) => (): unknown => {
    const ids = { memories: new Map(), entries: new Map(), sources: new Set() };
    return renderMemories(prepareAlone([{ ...readMemory(db, id, dreamer).memory, level: "whole" }], ids), drawnAs);
  };
  return (db, id) => [
    ["every reader", whole(db, id, false)],
    ["the dreamer", whole(db, id, true)],
  ];
}

/** 15. The store whole at the end: the foreign keys clean, and every visible memory drawn whole through the form. */
async function storeWhole(): Promise<void> {
  const drawsWhole = await drawings();
  // (its tables are read through the store's own readers, so it is opened as they open it: its version checked)
  const { openToRead } = await import(join(REPO, TREE, "store", "store.ts"));
  const db: Database = openToRead(join(RUN, "memory", "store.sqlite"));
  const failed: string[] = [];
  let drawn = 0;
  let foreignKeys: unknown[] = [];
  let memories = 0;
  try {
    foreignKeys = db.query("PRAGMA foreign_key_check").all();
    const ids = db.query<{ id: string }, []>("SELECT id FROM memories WHERE visible = 1 ORDER BY id").all();
    memories = ids.length;
    for (const { id } of ids) {
      for (const [reader, draw] of drawsWhole(db, id)) {
        try {
          draw();
          drawn += 1;
        } catch (error) {
          failed.push(`${id} (${reader}): ${String(error).slice(0, 300)}`);
        }
      }
    }
  } finally {
    db.close();
  }
  record({
    case: "15 the store whole at the end",
    expected:
      "`PRAGMA foreign_key_check` clean; every visible memory drawn whole, as each of its readers is shown it (the dreamer among them), with no error",
    pass: foreignKeys.length === 0 && failed.length === 0 && drawn > 0,
    evidence: { foreignKeys: foreignKeys.slice(0, 12), memories, drawn, failed: failed.slice(0, 12) },
  });
}

// -- 17. the cutter in the background ---------------------------------------------------------------------------------------

/**
 * The cutter's calls on the run's record (part `cutter`, its tool `cut`; the hold read shares the part, its tool
 * `blocks_to_cut`), each from when its send began to when it ended, and the thinker's own calls (its thinking, pause
 * and clean-up), each by when it began: those that began while a cutter's call was out.
 */
function cutterOverlap(): Record<string, unknown> {
  const all = calls();
  const toolsOf = (line: Record<string, unknown>): string => {
    if (typeof line.kept !== "string") {
      return "";
    }
    try {
      return JSON.stringify(
        at(JSON.parse(new TextDecoder().decode(Bun.gunzipSync(readFileSync(join(RUN, line.kept))))), "sent"),
      );
    } catch {
      return "";
    }
  };
  const cutters = all
    .filter((line) => line.part === "cutter" && !toolsOf(line).includes("blocks_to_cut"))
    .map((line) => ({ from: Number(line.startedAt), to: Number(line.at) }));
  const thinkers = all.filter((line) => String(line.part).startsWith("thinker"));
  const during = thinkers.filter((line) =>
    cutters.some((one) => Number(line.startedAt) > one.from && Number(line.startedAt) < one.to),
  );
  return {
    cutterCalls: cutters.length,
    cutterSeconds: Math.round(cutters.reduce((sum, one) => sum + (one.to - one.from), 0) * 10) / 10,
    thinkerCalls: thinkers.length,
    thinkerCallsBegunWhileCutterOut: during.length,
  };
}

/**
 * 17. The cutter in the background: its next call answered slowly; a message sent, so the thinker works until the
 * cutter is due and asks it; the thinker goes on calling while the answer is out; the run paused while it is still out.
 * Expected: the stop waits for the answer, exit 0, and saves with it taken (the block closed where it said, or its size
 * noted); carried on, the cutter is asked again only where the new live block, what the thinker added while it was out,
 * is already past the cutter's size (read, not checked). It starts from the question going out with the thinker at rest
 * or about to be (set up again where it went out mid-turn, `setUps`).
 */
async function cutterInBackground(): Promise<void> {
  const going = startRun();
  await rested(going);
  const before = savedNow();
  let marker = standin().length;
  // (where the cutter's question stands on the stand-in's log, by its place in the log: two lines in the same
  // millisecond are not told apart by their times)
  const slowLine = (): number =>
    standin()
      .slice(marker)
      .findIndex((line) => line.part === "cutter" && line.slow !== undefined);
  const thinkerAfter = (): Record<string, unknown>[] => {
    const asked = slowLine();
    return asked < 0
      ? []
      : standin()
          .slice(marker + asked + 1)
          .filter((line) => line.part === "thinker");
  };
  const thinkerAfterAsked = (): number => thinkerAfter().length;
  // The case starts from the slow question going out with the thinker at rest, or with only its resting step to come:
  // asked mid-turn, the rest of that turn and the next message's bring the thinker two cutter checks
  // behind, and it waits on the answer (`twoBehind`), as it should, with no rest before the stop. Where a cutter check
  // falls in a turn follows the size of what the thinker has added, not anything chosen here: a question asked mid-turn
  // is let be answered, the run let rest, and the slow question made ready again.
  let sent = 0;
  let out = false;
  let setUps = 0;
  while (setUps < 5 && !out) {
    setUps += 1;
    // (its answer out for longer than the thinker takes to answer a message and come to rest)
    await control({ slow: SLOW + 1, part: "cutter" });
    marker = standin().length;
    for (let n = 1; n <= 6 && slowLine() < 0; n += 1) {
      sent += 1;
      appendFileSync(join(RUN, "chat.jsonl"), personLine(`Has anything about the garden changed (${sent})?`));
      await until(() => slowLine() >= 0 || chatCheck().repliesAfterLastPerson === 1, 120);
    }
    if (slowLine() < 0) {
      break;
    }
    // its next step, if one comes: none (asked at rest) or its resting step is where this case starts from
    await until(() => thinkerAfter().length > 0, 1);
    const next = thinkerAfter()[0];
    out = next === undefined || (Array.isArray(next.calls) && next.calls.length === 0);
    if (!out) {
      await until(
        () =>
          standin()
            .slice(marker)
            .some((line) => line.part === "cutter" && line.late === true),
        SLOW + 3,
      );
      await rested(going);
    }
  }
  // (one more message once the question is out, so the thinker has work while the answer is out wherever in a turn
  // the cut fell: due at a turn's last step, the thinker comes to rest and waits on the answer, as it should, and
  // nothing would show it going on)
  // It is let answer that message and come to rest before the stop, so no thinker call is under way when the stop is
  // sent and "nothing sent after the stop" is read cleanly (a call under way at a stop finishes, as it should).
  let restedWhileOut = false;
  if (out) {
    const second = standin().length;
    appendFileSync(join(RUN, "chat.jsonl"), personLine("And the shed?"));
    sent += 1;
    restedWhileOut = await until(
      () =>
        standin()
          .slice(second)
          .some(
            (line) =>
              line.part === "thinker" && Array.isArray(line.calls) && line.calls.length === 0 && line.text !== "",
          ),
      SLOW + 1,
    );
  }
  await askedNothingNew();
  const thinkerWhileOut = thinkerAfterAsked();
  const stopAt = standin().length;
  const lateBeforeStop = standin()
    .slice(marker)
    .some((line) => line.part === "cutter" && line.late === true);
  const stopped = await pause(going, 90);
  const afterStop = standin().slice(stopAt);
  const answeredAfterStop = afterStop.some((line) => line.part === "cutter" && line.late === true);
  const sentAfterStop = afterStop.filter((line) => line.late !== true && line.control === undefined);
  const saved = savedNow();

  const again = startRun();
  const at = standin().length;
  await rested(again, 60);
  appendFileSync(join(RUN, "chat.jsonl"), personLine("And after that pause?"));
  const stepped = await until(() => asked(["thinker"], at).length > 0, 120);
  await rested(again, 120);
  const stopped2 = await pause(again);
  const order = asked(["cutter", "hold", "thinker-pause", "thinker-cleanup", "thinker"], at).map((line) =>
    String(line.part),
  );
  const beforeStep = order.slice(0, Math.max(0, order.indexOf("thinker")));
  const overlap = cutterOverlap();
  record({
    case: "17 the cutter in the background",
    expected:
      "the thinker calls on while the slow cutter's answer is out, answering a message sent then and coming to rest; SIGTERM while it is out: the stop waits for it, exit 0, nothing new sent, the answer taken in the save (the block closed, or its size noted); carried on, the checkpoint goes on and the cutter is asked again only where the new live block (what the thinker added while it was out) is past the cutter's size (read from the evidence, not checked); over the whole rehearsal, thinker calls begun while a cutter's call was out",
    pass:
      out &&
      thinkerWhileOut > 0 &&
      restedWhileOut &&
      !lateBeforeStop &&
      answeredAfterStop &&
      stopped.code === 0 &&
      sentAfterStop.length === 0 &&
      stepped &&
      stopped2.code === 0 &&
      Number(overlap.thinkerCallsBegunWhileCutterOut) > 0,
    evidence: {
      sent,
      setUps,
      out,
      thinkerWhileOut,
      restedWhileOut,
      lateBeforeStop,
      stopped,
      answeredAfterStop,
      sentAfterStop,
      before,
      saved,
      afterCarryOnInOrder: order.slice(0, 12),
      beforeThinkerStep: beforeStep,
      stopped2,
      overlap,
      said: said().slice(-1000),
    },
  });
}

// -- 18. the speaker's wait with a timeout --------------------------------------------------------------------------------

/** The speaker's requests from the call log's line `from` on whose text holds `words`. */
function speakerSentWith(from: number, words: string): number {
  return calls()
    .slice(from)
    .filter((line) => line.part === "speaker" && typeof line.kept === "string")
    .filter((line) =>
      new TextDecoder().decode(Bun.gunzipSync(readFileSync(join(RUN, String(line.kept))))).includes(words),
    ).length;
}

/**
 * 18b. Nothing comes: every wait of the speaker's asks for 2 seconds until the switch is cleared, so once the exchange
 * is over its timeout wakes it, it sees the line saying so, and waits again; cleared, it comes to rest. Expected: a
 * turn woken by the timeout after the least, 60 seconds, recorded with those seconds, the speaker sent the line, and
 * the run at rest once cleared. (The 60 seconds sleep a share of themselves in a rehearsal, `TIME_SCALE`; they are
 * still what is recorded and said.)
 */
async function timeoutFires(): Promise<void> {
  await control({ clear: true });
  const from = Date.now() / 1000;
  const callsFrom = calls().length;
  const going = startRun();
  await rested(going);
  await control({ speaker_timeout: 2 });
  appendFileSync(join(RUN, "chat.jsonl"), personLine("And the front bed?"));
  const fired = await until(() => ran().timeouts(from).length >= 1, 240);
  await control({ clear: true });
  const settled = await rested(going, 120);
  const woken = ran().timeouts(from);
  const shown = speakerSentWith(callsFrom, "Your wait's timeout of 60 seconds has passed, and nothing has arrived.");
  const stopped = await pause(going);
  record({
    case: "18b a wait's timeout wakes the speaker when nothing comes",
    expected:
      "with its waits asking for 2 seconds, taken as the least, 60, a turn is woken by the timeout (recorded with the 60 seconds waited), the speaker is sent the line saying the time passed; cleared, the run comes to rest; SIGTERM: exit 0",
    pass:
      fired &&
      woken.length >= 1 &&
      woken.every((seconds) => seconds === 60) &&
      shown >= 1 &&
      settled &&
      stopped.code === 0,
    evidence: { fired, woken: woken.length, firstWoken: woken[0] ?? null, shown, settled, stopped },
  });
}

// -- a chat begun with no speaker -----------------------------------------------------------------------------------------

/**
 * 19. A chat begun with no speaker (`speaker = false`), in a folder of its own: the person's line reaches the thinker
 * as a notification, its first line of work is done in its one container (its `share` refused as a tool it was not
 * given), what it says with `discuss` and what it wrote as it stopped land in `chat.jsonl` as lines from `thinker` (the
 * stop as `kind: "rested"`) and in its `~/chat`; a second line typed wakes it and is answered the same way; learning's
 * records are shown the work as the thinker had it (case 9's check). Nothing of a speaker: no call, no container; the
 * thinker's `internal_chat` and `collab/` there and empty (mounted in every chat, since the speaker can be switched on
 * later), and the speaker's `chat` kept with the chat, for one switched on later (case 20).
 */
async function noSpeaker(): Promise<void> {
  RUN = join(OUT, "alone");
  RUNS.push(RUN);
  mkdirSync(RUN, { recursive: true });
  writeFileSync(
    join(RUN, "config.toml"),
    `folder = ${JSON.stringify(WORK)}\ntime_zone = "Europe/Lisbon"\nspeaker = false\n`,
  );
  writeFileSync(join(RUN, "chat.jsonl"), personLine("What does the project folder hold?"));
  await control({ reset: true });
  const from = standin().length;
  const thinkerSteps = () =>
    standin()
      .slice(from)
      .filter((line) => line.part === "thinker" && typeof line.step === "number").length;
  const going = startRun();
  const worked = await until(() => thinkerSteps() >= FIRST_LINE.length, 240);
  const settled = await rested(going, 240);
  const own = (kind: string) => chat().filter((line) => line.from === "thinker" && line.kind === kind);
  const first = { said: own("message").length, rested: own("rested").length };
  appendFileSync(join(RUN, "chat.jsonl"), personLine("Which days is the garden watered?"));
  const answered = await until(() => own("message").length > first.said && own("rested").length > first.rested, 120);
  const again = await rested(going, 120);
  const stopped = await pause(going);
  const firstAsked = sentOf("thinker")[0]?.sent;
  const system = firstAsked?.messages[0];
  const text = readFileSync(join(REPO, "src", "thinker", "instructions", "continuous-no-speaker.md"), "utf8").replace(
    /\n$/,
    "",
  );
  const notified = (firstAsked?.messages ?? [])
    .slice(1)
    .filter((one) => typeof one.content === "string" && /<message id="C1"[^>]*from="Sam"/.test(one.content))
    .map((one) => one.role);
  const toolNames = JSON.stringify(firstAsked?.tools ?? []);
  const thinkerChat = existsSync(join(RUN, "thinker", "chat"))
    ? readFileSync(join(RUN, "thinker", "chat"), "utf8")
    : "";
  const [thinkerBox = "", speakerBox = ""] = containersOf(RUN);
  const there = (name: string): boolean =>
    Bun.spawnSync(["docker", "container", "inspect", name], { stdout: "ignore", stderr: "ignore" }).exitCode === 0;
  const speakerCalls = Object.keys(callsByPart()).filter((part) => part.startsWith("speaker"));
  // (and learning shown the work as the thinker had it: case 9's check, on this run)
  const learned = recordAgainstThinker();
  const evidence = {
    worked,
    settled,
    answered,
    again,
    stopped,
    chat: chat().map((line) => ({ from: line.from, kind: line.kind, cid: line.cid, text: line.text })),
    instructionsAsFile: typeof system?.content === "string" && system.content.startsWith(text),
    notifiedIn: notified,
    share: toolNames.includes('"share"'),
    discussToChat: toolNames.includes("Discuss this with the chat."),
    thinkerChat: { person: thinkerChat.includes('from="Sam"'), own: thinkerChat.includes('from="thinker"') },
    // (empty, but there: mounted in every chat so the speaker can be switched on)
    empty: [join("thinker", "internal_chat")].map(
      (one) => existsSync(join(RUN, one)) && readFileSync(join(RUN, one), "utf8") === "",
    ),
    collab: existsSync(join(RUN, "collab")),
    speakerChat: existsSync(join(RUN, "speaker", "chat"))
      ? readFileSync(join(RUN, "speaker", "chat"), "utf8") === thinkerChat
      : false,
    containers: { thinker: there(thinkerBox), speaker: there(speakerBox) },
    speakerCalls,
    record: { ...learned, differ: learned.differ.slice(0, 6) },
    said: said().slice(-600),
  };
  record({
    case: "19 a chat with no speaker",
    expected:
      "the typed line reaches the thinker as a notification; its work runs on the mode's instructions and tools (no share, discuss to the chat); its discuss and its stop land in chat.jsonl from thinker (the stop as rested) and in its ~/chat; a second line wakes it and is answered; no speaker call or container; the thinker's internal_chat empty and collab there; the speaker's chat the same as the thinker's; each region's record shown the work as the thinker had it; SIGTERM: exit 0",
    pass:
      worked &&
      settled &&
      answered &&
      again &&
      stopped.code === 0 &&
      own("message").length >= 2 &&
      own("rested").some((line) => line.text === "Done for now: the folder is summarised and the speaker has it.") &&
      [...own("message"), ...own("rested")].every((line) => typeof line.cid === "string") &&
      chat().every((line) => line.from !== "speaker") &&
      evidence.instructionsAsFile &&
      notified.length > 0 &&
      notified.every((role) => role === "system") &&
      !evidence.share &&
      evidence.discussToChat &&
      evidence.thinkerChat.person &&
      evidence.thinkerChat.own &&
      evidence.empty.every((one) => one) &&
      evidence.collab &&
      evidence.speakerChat &&
      evidence.containers.thinker &&
      !evidence.containers.speaker &&
      speakerCalls.length === 0 &&
      learned.checked > 0 &&
      learned.differ.length === 0,
    evidence,
  });
}

/** The container's own id in Docker (null: not there): the same id across starts is the same container, not remade. */
const containerId = (name: string): string | null => {
  const read = Bun.spawnSync(["docker", "container", "inspect", "--format", "{{.Id}}", name]);
  return read.exitCode === 0 ? read.stdout.toString().trim() : null;
};

/** The run's config written again with the speaker on or off, as the console's settings write it. */
const configWith = (speaker: boolean): void =>
  writeFileSync(
    join(RUN, "config.toml"),
    `folder = ${JSON.stringify(WORK)}\ntime_zone = "Europe/Lisbon"\n${speaker ? SPEAKER : "speaker = false\n"}`,
  );

/**
 * 20. The speaker switched, on case 19's chat: carried on with a speaker, the speaker's `~/chat` holds the chat so far
 * before its first turn, as its own container shows it; a new line reaches the speaker, which passes it on, and the
 * speaker replies. Paused, carried on with none again: a new line reaches the thinker and is answered by it, with no
 * speaker call. The thinker's container is the same one across both switches.
 */
async function speakerSwitched(): Promise<void> {
  const [thinkerBox = "", speakerBox = ""] = containersOf(RUN);
  const thinkerAt = containerId(thinkerBox);
  // on
  configWith(true);
  const earlier = existsSync(join(RUN, "speaker", "chat")) ? readFileSync(join(RUN, "speaker", "chat"), "utf8") : "";
  const speakerFrom = calls().filter((line) => String(line.part).startsWith("speaker")).length;
  const repliesFrom = replies().length;
  const on = startRun();
  const onRested = await rested(on, 120);
  const third = "Is the hose long enough for the far bed?";
  appendFileSync(join(RUN, "chat.jsonl"), personLine(third));
  const onAnswered = await until(() => replies().length > repliesFrom, 120);
  const onSettled = await rested(on, 120);
  const onStopped = await pause(on);
  const speakerSent = sentOf("speaker").map((one) => JSON.stringify(one.sent));
  // (its first turn's look at its home, in its own container: `~/chat` there, at least as long as the chat so far)
  const listed = speakerSent.flatMap((one) =>
    [...one.matchAll(/ (\d+) [A-Z][a-z]{2} +\d+ [\d:]+ chat\\n/g)].map((m) => Number(m[1])),
  );
  const readItsChat = earlier !== "" && listed.some((size) => size >= Buffer.byteLength(earlier));
  const firstReached =
    ran()
      .reached()
      .find((one) => one.text === third)?.side ?? null;
  const thinkerAfterOn = containerId(thinkerBox);
  const speakerMade = containerId(speakerBox) !== null;
  // off again
  configWith(false);
  const speakerCallsBefore = calls().filter((line) => String(line.part).startsWith("speaker")).length;
  const ownFrom = chat().filter((line) => line.from === "thinker" && line.kind === "message").length;
  const off = startRun();
  const offRested = await rested(off, 120);
  const fourth = "Should the hose be replaced before summer?";
  appendFileSync(join(RUN, "chat.jsonl"), personLine(fourth));
  const offAnswered = await until(
    () => chat().filter((line) => line.from === "thinker" && line.kind === "message").length > ownFrom,
    120,
  );
  const offSettled = await rested(off, 120);
  const offStopped = await pause(off);
  const fourthReached = ran()
    .reached()
    .filter((one) => one.text === fourth)
    .map((one) => one.side);
  const speakerCallsAfter = calls().filter((line) => String(line.part).startsWith("speaker")).length;
  const thinkerAfterOff = containerId(thinkerBox);
  const evidence = {
    earlier: { person: earlier.includes('from="Sam"'), thinker: earlier.includes('from="thinker"') },
    onRested,
    onAnswered,
    onSettled,
    onStopped,
    speakerCalls: speakerCallsBefore - speakerFrom,
    readItsChat,
    firstReached,
    speakerMade,
    offRested,
    offAnswered,
    offSettled,
    offStopped,
    fourthReached,
    speakerCallsWhileOff: speakerCallsAfter - speakerCallsBefore,
    thinkerContainer: { first: thinkerAt, afterOn: thinkerAfterOn, afterOff: thinkerAfterOff },
    chat: chat().map((line) => ({ from: line.from, kind: line.kind, cid: line.cid })),
    said: said().slice(-600),
  };
  record({
    case: "20 the speaker switched on and off",
    expected:
      "switched on: the speaker's ~/chat holds the earlier lines before its first turn, as its own container shows it; the new line reaches the speaker first and the speaker replies; switched off: the new line reaches the thinker alone and it answers in the chat, no speaker call; the thinker's container the same across both; SIGTERM: exit 0 each time",
    pass:
      evidence.earlier.person &&
      evidence.earlier.thinker &&
      onRested &&
      onAnswered &&
      onStopped.code === 0 &&
      evidence.speakerCalls > 0 &&
      readItsChat &&
      firstReached === "speaker" &&
      speakerMade &&
      offRested &&
      offAnswered &&
      offStopped.code === 0 &&
      fourthReached.length > 0 &&
      fourthReached.every((side) => side === "thinker") &&
      evidence.speakerCallsWhileOff === 0 &&
      thinkerAt !== null &&
      thinkerAfterOn === thinkerAt &&
      thinkerAfterOff === thinkerAt,
    evidence,
  });
}

// -- the rehearsal --------------------------------------------------------------------------------------------------------

mkdirSync(OUT, { recursive: true });
lay();
const server = Bun.spawn(
  [process.execPath, join(import.meta.dir, "standin.ts"), "--port", String(PORT), "--log", LOG],
  {
    stdout: Bun.file(join(OUT, "standin.out")),
    stderr: Bun.file(join(OUT, "standin.out")),
  },
);
await until(
  () => existsSync(join(OUT, "standin.out")) && readFileSync(join(OUT, "standin.out"), "utf8").includes("stand-in"),
  10,
);
try {
  if (option("--probe") === "no-speaker") {
    await noSpeaker();
    await speakerSwitched();
  } else {
    await plain();
    await carryOn();
    // (the cases about a wait, a retry or a timeout are run only when asked, `--slow-cases`: the everyday
    // rehearsal exercises the code end to end without them)
    if (SLOW_CASES) {
      await pauseInFlight();
      await failure();
    }
    await backgroundFailure();
    if (SLOW_CASES) {
      await streamFaults();
    }
    await refusal("speaker");
    await refusal("thinker");
    await starterGone();
    if (SLOW_CASES) {
      // (asked once more ten seconds on, then sent to the fallback model: a retry too, and it passes only after the
      // cases above it here have run)
      await backgroundRefusal();
      await pauseInCheckpoint();
    }
    await dreamerActs();
    await dreamerFollowUps();
    asTheThinkerSaw();
    groupings();
    linksKinds();
    dreamerRows();
    await afterActs();
    // (it waits several minutes for a coincidence of timing: run only when asked)
    if (SLOW_CASES) {
      await lookAfterWait();
    }
    await storeWhole();
    if (SLOW_CASES) {
      await cutterInBackground();
      await timeoutFires();
    }
    await noSpeaker();
    await speakerSwitched();
  }
} finally {
  writeFileSync(
    join(OUT, "report.json"),
    `${JSON.stringify({ found, store: storeCounts(), calls: callsByPart(), chat: chat() }, null, 2)}\n`,
  );
  server.kill();
  CLAUDE.stop();
  if (!KEEP) {
    const removed = Bun.spawnSync(["docker", "rm", "-f", ...containers()]);
    console.log(`\ncontainers removed: ${removed.stdout.toString().trim().split("\n").join(", ")}`);
  } else {
    console.log(`\ncontainers kept: ${containers().join(", ")}`);
  }
  console.log(`report: ${join(OUT, "report.json")}`);
  console.log(`\nseconds by case:`);
  for (const one of found) {
    console.log(`  ${String(one.seconds).padStart(6)}  ${one.pass ? "pass" : "FAIL"}  ${one.case}`);
  }
  console.log(`  ${String(Math.round((Date.now() - began) / 100) / 10).padStart(6)}  the whole rehearsal`);
  // a failed case fails the rehearsal, so an exit of 0 means every case passed
  if (found.some((one) => !one.pass)) {
    process.exitCode = 1;
  }
}
