/**
 * A Claude model asked through Claude Code (`claude -p`), signed in on the person's own plan, in place of the API: for the
 * speaker, whose one long conversation a Claude Code session can hold. What asks it sees a model like any other: a
 * request in, one reply out.
 *
 * One Claude Code process runs, with our instructions as its system prompt and our tools as its only ones. It asks the
 * model and holds the conversation; a tool the model calls comes here (`claude-code-pipe.ts` carries it) and is left
 * waiting. So:
 *
 *   a reply      what the model said and called, once it has said it all
 *   a request    all that was said before, and something new. The new part alone is passed on: a result answers its
 *                waiting call, and anything else is said as the person's
 *   a new start  a request that does not go on from the last (room was made, the instructions changed) begins another
 *                session, given what stands before it as text. One that goes on from a session whose process has
 *                stopped (a pause) takes that session up again
 *
 * Claude Code adds a few lines of its own to the request: that it is an agent on its kit, the folder and machine it
 * runs on, and the date.
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { messagesInText } from "../shared/messages-in-text.ts";
import type { Reply, ToolCall } from "../shared/model.ts";
import type { ModelMessage, Request } from "../shared/request.ts";
import {
  type Declined,
  type Heard,
  LADDER,
  type Model,
  type Refused,
  RefusedError,
  ridden,
  type Tried,
  type Try,
  type Used,
  waited,
  whyDeclined,
} from "./driver.ts";

/** The name our tools are served under; Claude Code puts it before each tool's own. */
const SERVER = "harness";
const PREFIX = `mcp__${SERVER}__`;
/** Where its sessions are run, so that one can be taken up again: an empty folder. */
const FOLDER = join(homedir(), ".cache", "harness-speaker");
/** How long a call may wait for its answer, in ms: a `wait` may stand for days. */
const CALL_WAITS = 2_000_000_000;
/** The most a reply may be, in tokens: the model's own most. */
const REPLY_MOST = 128_000;

/** The wait after the plan's limit is met, in seconds, where it is not said when that ends. */
const LIMIT_WAIT = 900;

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : {}; // cast: an object, checked

/** What a reply keeps of where it was made: the session, so it can be taken up again. */
type Native = Readonly<{ claudeCode: string }>;
const sessionOf = (message: ModelMessage | undefined): string | null =>
  message?.role === "assistant" && typeof fields(message.native)["claudeCode"] === "string"
    ? String(fields(message.native)["claudeCode"])
    : null;

/** A message as it is compared with one sent before: without what only its provider reads. */
const plain = (message: ModelMessage): string =>
  JSON.stringify(message.role === "assistant" ? [message.content, message.calls.map((call) => call.id)] : message);

/** What the model said, whole. */
type Said = Readonly<{ text: string; calls: ToolCall[]; usage: Fields; cut: boolean; first: number }>;

/** The model, for each thing asked of it in the one conversation (`heard`, `tried`: told of that thing's calls). */
export function claudeCode({
  model,
  effort,
}: {
  model: string;
  effort: string;
}): (heard?: Heard, tried?: Tried) => Model {
  let live: Session | null = null;
  const close = (): void => {
    live?.end();
    live = null;
  };

  /** the reply to a request: in the session there is where the request goes on from it, else in another */
  const replyTo = async (request: Request, stop: AbortSignal): Promise<Said> => {
    const [first, ...messages] = request.messages;
    const told = JSON.stringify([first?.content, request.tools]);
    if (live !== null && !live.goesOn(told, messages)) {
      close();
    }
    const at = messages.findLastIndex((message) => message.role === "assistant");
    // (null: none to take up, or it is there already)
    let takesUp = live === null ? sessionOf(messages[at]) : null;
    while (true) {
      if (live === null) {
        const session = begun({ model, effort, request, told, takesUp, had: messages.slice(0, at + 1) });
        live = session;
        stop.addEventListener("abort", () => session.endOnceIdle(), { once: true });
      }
      live.tell(messages);
      try {
        return await live.reply();
      } catch (error) {
        // (a session no longer kept: another is begun, given it all)
        if (takesUp === null || !(error instanceof Error && error.message.includes("No conversation found"))) {
          throw error;
        }
        takesUp = null;
        close();
      }
    }
  };

  return (heard, tried) => async (request, stop) => {
    const sent = { model, through: "Claude Code", ...asSent(request) };
    const once = async (): Promise<Try<Reply | Refused>> => {
      const began = Date.now();
      const times = () => ({ startedAt: began / 1000, seconds: (Date.now() - began) / 1000 });
      try {
        const said = await replyTo(request, stop);
        const native: Native = { claudeCode: live?.session() ?? "" };
        const reply: Reply = {
          reasoning: "",
          text: said.text,
          calls: said.calls,
          native,
          ...(said.cut ? { stopped: "length" as const } : {}),
        };
        live?.replied(reply);
        const content = [
          { type: "text", text: said.text },
          ...said.calls.map((call) => ({ type: "tool_use", id: call.id, name: call.name, input: call.args })),
        ];
        const line = { ...times(), firstAt: said.first / 1000, used: usedBy(model, said.usage), sent };
        return { answer: reply, line: { ...line, answer: { content } } };
      } catch (error) {
        close();
        if (error instanceof RefusedError) {
          const refused = error.message;
          return { answer: { kind: "refused", said: refused }, line: { ...times(), model, sent, refused } };
        }
        return error instanceof WaitError
          ? { busy: { why: error.message, ...(error.seconds === null ? {} : { after: error.seconds }) } }
          : { failed: error, line: { ...times(), model, sent } };
      }
    };
    try {
      const ask = () => ridden(once, { stop, model, ...(heard ? { heard } : {}), ...(tried ? { tried } : {}) });
      // (refused: asked once more after a wait, as on the API)
      let reply = await ask();
      if ("kind" in reply) {
        const wait = LADDER.at(-1) ?? 0;
        tried?.({ level: "call", try: 2, of: 2, why: reply.said, fault: "other", wait });
        await waited(wait, stop);
        reply = await ask();
      }
      if ("kind" in reply) {
        throw new RefusedError(reply.said);
      }
      return reply;
    } finally {
      // (asked to stop: a reply under way was let finish, and nothing more is asked)
      if (stop.aborted) {
        close();
      }
    }
  };
}

/** It cannot answer now and will later: the plan's limit is used up, or the service is busy. */
class WaitError extends Error {
  constructor(
    why: string,
    /** when to ask again; null: not said */
    readonly seconds: number | null,
  ) {
    super(why);
  }
}

/** What it used. (Its cost is the plan's: none is known.) */
function usedBy(model: string, usage: Fields): Used {
  const of = (name: string): number => (typeof usage[name] === "number" ? usage[name] : 0);
  return {
    model,
    id: null,
    in: of("input_tokens"),
    cacheRead: of("cache_read_input_tokens"),
    cacheWrite: of("cache_creation_input_tokens"),
    out: of("output_tokens"),
    reasoning: null,
    usd: null,
    host: "Claude Code",
  };
}

/** The request as the log keeps it. */
const asSent = ({ messages, tools }: Request): Fields => ({
  messages: messages.map((message) =>
    message.role === "assistant"
      ? {
          role: "assistant",
          content: message.content,
          tool_calls: message.calls.map(({ id, name, args }) => ({
            id,
            function: { name, arguments: JSON.stringify(args) },
          })),
        }
      : message.role === "tool"
        ? { role: "tool", tool_call_id: message.callId, content: message.content }
        : { role: message.role, content: message.content },
  ),
  tools,
});

/** The environment Claude Code is run in: no key of ours, so that it goes on the plan it is signed in to. */
function environment(): Record<string, string> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (one): one is [string, string] => one[1] !== undefined && !/^(ANTHROPIC_|CLAUDE)/.test(one[0]),
    ),
  );
  // (a rehearsal's stand-in for Claude's API, with a made-up key and a folder of its own for its settings)
  const standIn = process.env["HARNESS_CLAUDE_CODE_URL"]?.trim();
  return {
    ...env,
    DISABLE_COMPACT: "1",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(REPLY_MOST),
    MCP_TOOL_TIMEOUT: String(CALL_WAITS),
    ...(standIn
      ? { ANTHROPIC_BASE_URL: standIn, ANTHROPIC_API_KEY: "stand-in", CLAUDE_CONFIG_DIR: join(FOLDER, "stand-in") }
      : {}),
  };
}

/** One Claude Code process, on a session of its own or one taken up again. */
function begun({
  model,
  effort,
  request,
  told,
  takesUp,
  had: before,
}: {
  model: string;
  effort: string;
  request: Request;
  /** the instructions and tools it is begun with */
  told: string;
  /** the session to take up again (null: a new one), and the messages that one has */
  takesUp: string | null;
  had: readonly ModelMessage[];
}) {
  /** the messages the session has */
  let had: string[] = takesUp === null ? [] : before.map(plain);
  let session = takesUp;
  /** the calls of the last reply made here, each waiting for an answer */
  let calls: readonly ToolCall[] = [];

  // -- the tools ------------------------------------------------------------------------------------------------------
  const id = crypto.randomUUID();
  const place = join(tmpdir(), `harness-${id}`);
  mkdirSync(place, { recursive: true });
  mkdirSync(FOLDER, { recursive: true });
  const socketAt = join(place, "tools");
  /** calls waiting for an answer, and answers waiting for their call, by the call's id */
  const waiting = new Map<string, (text: string) => void>();
  const answers = new Map<string, string>();
  const names = new Set(request.tools.map((tool) => tool.name));
  const answer = (call: string, text: string): void => {
    const give = waiting.get(call);
    waiting.delete(call);
    if (give === undefined) {
      answers.set(call, text);
    } else {
      give(text);
    }
  };
  const asked = (message: Fields, say: (result: Fields) => void): void => {
    const params = fields(message["params"]);
    const result = (value: unknown): void => say({ jsonrpc: "2.0", id: message["id"], result: value });
    if (message["method"] === "initialize") {
      const serverInfo = { name: SERVER, version: "1" };
      result({ protocolVersion: params["protocolVersion"], capabilities: { tools: {} }, serverInfo });
    } else if (message["method"] === "tools/list") {
      result({
        tools: request.tools.map(({ name, description, parameters }) => ({
          name,
          description,
          inputSchema: parameters,
        })),
      });
    } else if (message["method"] === "tools/call") {
      const call = String(fields(params["_meta"])["claudecode/toolUseId"]);
      const give = (text: string): void => result({ content: [{ type: "text", text }] });
      const had = answers.get(call);
      answers.delete(call);
      if (had === undefined) {
        waiting.set(call, give);
      } else {
        give(had);
      }
    } else if (message["id"] !== undefined) {
      say({ jsonrpc: "2.0", id: message["id"], error: { code: -32601, message: "no such method" } });
    }
  };
  const write = writer();
  const server = Bun.listen<{ lines: (bytes: Uint8Array) => void }>({
    unix: socketAt,
    socket: {
      open: (socket) => {
        socket.data = { lines: byLine((line) => asked(line, (out) => write(socket, `${JSON.stringify(out)}\n`))) };
      },
      data: (socket, bytes) => socket.data.lines(bytes),
      drain: (socket) => write(socket, ""),
    },
  });

  // -- the process ----------------------------------------------------------------------------------------------------
  const settings = {
    mcpServers: {
      [SERVER]: { command: process.execPath, args: [join(import.meta.dir, "claude-code-pipe.ts"), socketAt] },
    },
  };
  writeFileSync(join(place, "instructions.md"), request.messages[0]?.content ?? "");
  writeFileSync(join(place, "tools.json"), JSON.stringify(settings));
  const child = Bun.spawn(
    [
      ...["claude", "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"],
      ...["--include-partial-messages", "--system-prompt-file", join(place, "instructions.md")],
      ...["--tools", "", "--strict-mcp-config", "--mcp-config", join(place, "tools.json")],
      ...["--allowedTools", `mcp__${SERVER}`, "--setting-sources", "", "--disable-slash-commands"],
      ...["--model", model, "--effort", effort],
      ...(takesUp === null ? [] : ["--resume", takesUp]),
    ],
    { cwd: FOLDER, env: environment(), stdin: "pipe", stdout: "pipe", stderr: "pipe" },
  );
  const over = (): void => {
    server.stop(true);
    rmSync(place, { recursive: true, force: true });
  };

  // -- what it says ---------------------------------------------------------------------------------------------------
  /** replies made and not yet asked for, and who is waiting for the next */
  const replies: Said[] = [];
  let failed: Error | null = null;
  let wake = (): void => undefined;
  let parts: Fields[] = [];
  let usage: Fields = {};
  let first = 0;
  let textBefore = "";
  /** what it last said of the plan's limits */
  let limits: Fields = {};
  const fail = (why: string): void => {
    const said = `Claude Code: ${why}`;
    const ends = Number(limits["resetsAt"]) - Date.now() / 1000;
    if (limits["status"] === "rejected" || /hit your .*limit/i.test(why)) {
      failed ??= new WaitError(said, ends > 0 ? ends + 30 : LIMIT_WAIT);
    } else if (/API Error: (408|429|5\d\d)|overloaded|connection error/i.test(why)) {
      failed ??= new WaitError(said, null);
    } else {
      failed ??= new Error(said);
    }
    wake();
  };
  const heardEvent = (event: Fields): void => {
    const index = Number(event["index"]);
    const delta = fields(event["delta"]);
    switch (event["type"]) {
      case "message_start":
        parts = [];
        usage = { ...fields(fields(event["message"])["usage"]) };
        first = Date.now();
        break;
      case "content_block_start":
        parts[index] = { ...fields(event["content_block"]), written: "" };
        break;
      case "content_block_delta": {
        const part = parts[index];
        if (part !== undefined) {
          part["written"] = `${String(part["written"])}${String(delta["text"] ?? delta["partial_json"] ?? "")}`;
        }
        break;
      }
      case "message_delta":
        usage = { ...usage, ...fields(event["usage"]), stop: delta["stop_reason"], declined: delta["stop_details"] };
        break;
      case "message_stop": {
        if (usage["stop"] === "refusal") {
          const declined = usage["declined"] as Declined | null | undefined; // cast: as the API sends it
          failed ??= new RefusedError(`Claude Code: the model declined the request (${whyDeclined(declined)})`);
          wake();
          break;
        }
        const text =
          textBefore + parts.flatMap((one) => (one["type"] === "text" ? [String(one["written"])] : [])).join("");
        const calls = parts.flatMap((one) => (one["type"] === "tool_use" ? [callOf(one)] : []));
        const ours = calls.filter((call) => names.has(call.name));
        // (it called only what is not ours: Claude Code answers that itself, and asks its model again)
        if (calls.length > 0 && ours.length === 0) {
          textBefore = text;
          break;
        }
        textBefore = "";
        replies.push({ text, calls: ours, usage, cut: usage["stop"] === "max_tokens", first });
        wake();
        break;
      }
    }
  };
  const heardLine = (line: Fields): void => {
    if (typeof line["session_id"] === "string") {
      session = line["session_id"];
    }
    if (line["type"] === "stream_event") {
      heardEvent(fields(line["event"]));
    } else if (line["type"] === "system" && line["subtype"] === "init" && !process.env["HARNESS_CLAUDE_CODE_URL"]) {
      // (never on a key: this route runs on the plan Claude Code is signed in to)
      if (line["apiKeySource"] !== undefined && line["apiKeySource"] !== "none") {
        fail("it is using an API key and not your plan: run `claude` in a terminal and sign in with /login");
        child.kill();
      }
    } else if (line["type"] === "rate_limit_event") {
      limits = fields(line["rate_limit_info"]);
    } else if (line["type"] === "result" && line["is_error"] === true) {
      const errors = Array.isArray(line["errors"]) ? line["errors"].join("; ") : "";
      fail(String(line["result"] ?? "") || errors || String(line["subtype"]));
    }
  };
  void (async () => {
    const read = byLine(heardLine);
    for await (const bytes of child.stdout) {
      read(bytes);
    }
  })();
  void (async () => {
    const said = (await new Response(child.stderr).text()).trim();
    fail(`it ended (${await child.exited})${said === "" ? "" : `: ${said.slice(-600)}`}`);
    over();
  })();

  let isAsked = false;
  const say = (content: string): void => {
    child.stdin.write(`${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`);
    child.stdin.flush();
  };
  return {
    session: (): string => session ?? "",
    /** whether a request is what the session has, and more */
    goesOn: (nowTold: string, now: readonly ModelMessage[]): boolean =>
      failed === null &&
      nowTold === told &&
      now.length > had.length &&
      had.every((one, n) => one === plain(now[n] as ModelMessage)), // cast: within its length
    /** what is new in these messages, passed on */
    tell: (now: readonly ModelMessage[]): void => {
      isAsked = true;
      const fresh = now.slice(had.length);
      if (calls.length === 0) {
        // (nothing of its waits here: it is new, or taken up again after a stop, or its last reply made no call)
        say(fresh.length === 1 ? (fresh[0]?.content ?? "") : messagesInText(fresh).join("\n"));
      } else {
        const results = new Map(fresh.flatMap((one) => (one.role === "tool" ? [[one.callId, one.content]] : [])));
        const more = fresh.flatMap((one) => (one.role === "tool" ? [] : [one.content]));
        for (const [n, call] of calls.entries()) {
          const text = results.get(call.id) ?? "";
          // (what came besides goes with the last of them: nothing can be said to it while a call waits)
          answer(call.id, n === calls.length - 1 ? [text, ...more].filter((one) => one !== "").join("\n\n") : text);
        }
      }
      calls = [];
      had = now.map(plain);
    },
    reply: async (): Promise<Said> => {
      while (replies.length === 0 && failed === null) {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
      const next = replies.shift();
      if (next === undefined) {
        throw failed ?? new Error("Claude Code: it said nothing");
      }
      return next;
    },
    /** the reply, as the next request will hold it (one with nothing in it is not sent back) */
    replied: (reply: Reply): void => {
      isAsked = false;
      calls = reply.calls;
      if (reply.text !== "" || reply.calls.length > 0) {
        had.push(plain({ role: "assistant", content: reply.text, reasoning: null, calls: reply.calls }));
      }
    },
    end: (): void => {
      child.kill();
    },
    endOnceIdle: (): void => {
      if (!isAsked) {
        child.kill();
      }
    },
  };
}

type Session = ReturnType<typeof begun>;

/** A call the model made of a tool, by the tool's own name. */
function callOf(part: Fields): ToolCall {
  const name = String(part["name"]).replace(PREFIX, "");
  const written = String(part["written"]);
  const id = String(part["id"]);
  try {
    return { id, name, args: fields(JSON.parse(written === "" ? "{}" : written)) };
  } catch {
    return { id, name, args: {}, unreadable: "its arguments were not JSON", raw: written };
  }
}

/** Text written to a socket, in order: what it does not take at once is held until it can (`drain`). */
function writer(): (socket: { write: (bytes: Uint8Array) => number }, text: string) => void {
  let held = new Uint8Array();
  return (socket, text) => {
    held = Buffer.concat([held, new TextEncoder().encode(text)]);
    held = held.subarray(Math.max(0, held.length === 0 ? 0 : socket.write(held)));
  };
}

/** Each whole line of what comes, read as JSON (a line that is not is passed over). */
function byLine(take: (line: Fields) => void): (bytes: Uint8Array) => void {
  const decoder = new TextDecoder();
  let held = "";
  return (bytes) => {
    held += decoder.decode(bytes, { stream: true });
    const lines = held.split("\n");
    held = lines.pop() ?? "";
    for (const line of lines) {
      let read: unknown;
      try {
        read = JSON.parse(line);
      } catch {
        continue;
      }
      take(fields(read));
    }
  };
}
