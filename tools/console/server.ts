/**
 * The console: a chat app on this machine for running the harness and seeing how it works. README.md says
 * what it shows. `bun tools/console/server.ts [--port 8775] [--runs FOLDER] [--dev]`.
 */

import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULTS } from "../../src/config.ts";
import { claudeCalls } from "./claude-calls.ts";
import { CHOICES, chooseFolder, createDrive } from "./drive.ts";
import { createFiles } from "./files.ts";
import { createMemories } from "./memory.ts";
import { numberedIn, opensAs } from "./numbered.ts";
import page from "./page/index.html";
import { createRuns, Refused } from "./runs.ts";
import { createStatus } from "./status.ts";
import { createSummaries } from "./summaries.ts";
import type { Choices, Numbered, Settings } from "./types.ts";

const { values } = parseArgs({
  options: {
    dev: { type: "boolean", default: false },
    port: { type: "string", default: "8775" },
    runs: { type: "string", default: join(import.meta.dir, "..", "..", "runs") },
  },
});
mkdirSync(values.runs, { recursive: true });
const folder = realpathSync(values.runs);
const port = Number(values.port);

const { ANTHROPIC_API_KEY, ANTHROPIC_API_KEY_2, HARNESS_CLAUDE_URL } = process.env;
const { url } = claudeCalls({
  keys: [ANTHROPIC_API_KEY, ANTHROPIC_API_KEY_2].flatMap((key) => key?.trim() || []),
  ...(HARNESS_CLAUDE_URL ? { upstream: HARNESS_CLAUDE_URL } : {}),
});
// (read by this console's own calls, and given to each live run)
process.env.HARNESS_CLAUDE_URL = url;

const { driving, over } = createDrive(folder);
const runs = createRuns(folder, driving);
const memories = createMemories(runs);
const drive = over(runs, memories);
const status = createStatus(runs, memories);
const summaries = createSummaries(runs);
/** what each number shown in a call, or in the calls of a thing done, stands for */
const numbered = (chat: string, call: number | null, step: number | null): Numbered => {
  const logged = runs.numbers(chat, call, step);
  return memories.reading(chat, (store) =>
    logged !== null ? opensAs(logged, store) : call === null ? {} : numberedIn(runs.call(chat, call).sent, store),
  );
};
const files = createFiles(runs);

/** What the page asks to see. `q`: the address's own values. */
const read: Record<string, (chat: string, q: (name: string) => string) => unknown> = {
  chats: () => runs.list(),
  choices: (): Choices => ({
    ...CHOICES,
    speaker: DEFAULTS.speaker,
    defaults: { ...DEFAULTS, speaker: null, folder: "", folders: [], others: DEFAULTS.others.model, standIn: true },
  }),
  chat: (chat) => runs.chat(chat),
  status: (chat) => status.now(chat),
  divided: (chat) => status.divided(chat),
  numbered: (chat, q) => numbered(chat, Number(q("call")) || null, Number(q("step")) || null),
  "learn-runs": (chat) => status.learnRuns(chat),
  "first-looks": (chat) => status.firstLooks(chat),
  "dream-looks": (chat) => status.dreamLooks(chat),
  version: (chat) => runs.version(chat),
  messages: (chat) => runs.messages(chat),
  settings: (chat) => drive.settingsOf(chat),
  log: (chat, q) =>
    runs.log(chat, { who: q("who").split(","), until: Number(q("until")) || 1e12, limit: Number(q("limit")) || 60 }),
  step: (chat, q) => runs.step(chat, Number(q("id"))),
  looks: (chat) => runs.looks(chat),
  came: (chat, q) => runs.came(chat, Number(q("id"))),
  "in-view": (chat, q) => runs.inView(chat, Number(q("at")) || 1e12),
  spans: (chat) => runs.spans(chat),
  "under-way": (chat) => runs.underWay(chat),
  spent: (chat, q) => runs.spent(chat, Number(q("at")) || 1e12),
  calls: (chat, q) =>
    runs.calls(chat, {
      part: q("part"),
      how: q("how"),
      before: Number(q("before")) || 1e12,
      until: Number(q("at")) || 1e12,
    }),
  shares: (chat, q) => runs.shares(chat, Number(q("id"))),
  call: (chat, q) => runs.call(chat, Number(q("id"))),
  files: (chat, q) => files.folder(chat, q("side"), q("path")),
  file: (chat, q) => files.file(chat, q("side"), q("path")),
  wrote: (chat) => runs.wrote(chat),
  steps: (chat) => memories.steps(chat),
  memories: (chat, q) => memories.list(chat, Number(q("at")) || null),
  memory: (chat, q) => memories.memory(chat, q("id"), Number(q("at")) || null),
  history: (chat) => memories.history(chat),
};

/** What the page asks to be done. */
type Asked = {
  settings: Settings;
  from: string;
  text: string;
  confirmed: string;
  name: string;
  /** the chat whose harness is brought into this one, and what it is called here */
  other: string;
  theirName: string;
  pinned: boolean;
  /** what the part to be summarised is called */
  is: string;
  /** the message replied to, by its id */
  to?: string | null;
  memory?: string | null;
};
const act: Record<string, (chat: string, asked: Asked) => unknown> = {
  plan: (chat, { settings, memory }) => drive.planOf(settings, chat || null, memory ?? null),
  start: (_, { settings, memory, from, text, confirmed }) =>
    drive.start(settings, memory ?? null, from, text, confirmed),
  "choose-folder": () => chooseFolder(),
  "carry-on": (chat, { confirmed }) => drive.carryOn(chat, confirmed),
  pause: (chat) => drive.pause(chat),
  "new-view": (chat) => drive.newView(chat),
  send: (chat, { from, text, to }) => drive.say(chat, from, text, to ?? null),
  change: (chat, { settings }) => drive.change(chat, settings),
  share: (chat, { name, other, theirName }) => drive.share(chat, name, other, theirName),
  unshare: (chat) => drive.unshare(chat),
  pin: (chat, { pinned }) => drive.pin(chat, pinned),
  rename: (chat, { name }) => drive.rename(chat, name),
  // (a part of what a model was sent is too long for an address, so what is kept of it is asked for here too)
  summary: (chat, { text }) => summaries.kept(chat, text),
  summarise: (chat, { is, text }) => summaries.make(chat, is, text),
  reveal: (chat) => void Bun.spawn(["open", runs.folderOf(chat)]),
  delete: async (chat) => {
    await drive.remove(chat);
    memories.letGo(chat);
    runs.close(chat);
  },
};

/** An answer, or why there is none. */
async function answer(work: () => unknown): Promise<Response> {
  try {
    return Response.json((await work()) ?? null);
  } catch (error) {
    if (!(error instanceof Refused)) {
      console.error(error);
    }
    const why = error instanceof Error ? error.message : String(error);
    return Response.json({ why }, { status: error instanceof Refused ? 409 : 500 });
  }
}

/** Only this page, on this machine: another site's page could otherwise ask through the browser. */
const isOurs = (request: Request): boolean => {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  const origin = request.headers.get("origin");
  return hosts.includes(request.headers.get("host") ?? "") && (origin === null || hosts.includes(new URL(origin).host));
};

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  idleTimeout: 60,
  // (`--dev`: the page is made again as its files change)
  development: values.dev,
  routes: {
    "/": page,
    "/api/:what": async (request, server) => {
      if (!isOurs(request)) {
        return new Response("not from this page", { status: 403 });
      }
      const url = new URL(request.url);
      const chat = url.searchParams.get("chat") ?? "";
      const { what } = request.params;
      if (request.method === "GET") {
        const ask = read[what];
        return ask === undefined
          ? new Response(null, { status: 404 })
          : answer(() => ask(chat, (name) => url.searchParams.get(name) ?? ""));
      }
      const doIt = request.method === "POST" ? act[what] : undefined;
      if (doIt === undefined || request.headers.get("content-type") !== "application/json") {
        return new Response(null, { status: 404 });
      }
      // (a person choosing a folder, or a big chat being copied, takes as long as it takes)
      server.timeout(request, 0);
      const asked = (await request.json()) as Asked; // cast: this page's own request; each act checks what it uses
      return answer(() => doIt(chat, asked));
    },
  },
});
console.log(`the console: ${server.url}  (chats in ${folder})`);

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    if (!stopping) {
      stopping = true;
      console.log("stopping: a chat going is paused first");
      await drive.stop();
      process.exit(0);
    }
  });
}
