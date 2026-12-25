/**
 * Running one of the thinker's calls: this is the thinker's `runCall` (`thinker.ts`). A call is checked, then run, and
 * comes to a result. Nothing here changes the context: a tool says what happened (`Ran`) and the thinker's loop puts it
 * in.
 *
 * The `cue` a tool is offered with is no part of the call: it is taken off before the call is checked or run, so every tool
 * answers exactly as it would have without it. What the cues bring is fetched once for a whole reply, with the last
 * of its calls, and stands after that reply's results.
 */

import { isObject } from "../lib/json.ts";
import { type XmlNode, xmlOf } from "../lib/xml.ts";
import { renderOpened } from "../shared/context/render.ts";
import type { Block, Config, Context, Memory, MemoryChunk, Source } from "../shared/context/types.ts";
import type { ToolSpec } from "../shared/request.ts";
import { type Tools, takesCue } from "../shared/tool-run.ts";
import { checkedCall } from "../shared/tools/checked.ts";
import type { WriteNote } from "../shared/tools/note.ts";
import { holdsMessages, resultSource } from "../shared/tools/results.ts";
import { type Discussion, discuss, type OtherSide, share } from "./discuss.ts";
import { dismiss } from "./dismiss.ts";
import { note } from "./note.ts";
import { open } from "./open.ts";
import { prompt } from "./prompts.ts";
import { callsToRun, type Ran, withResult } from "./thinker.ts";

type Call = Extract<Block, { kind: "call" }>;
type View = Extract<Block, { kind: "view" }>;
/** What a call did, before what the reply's cues bring is added. */
type Did = Omit<Ran, "brought">;

/** A cue as the thinker wrote it, and the call it was on. */
export type Cue = Readonly<{ call: string; tool: string; cue: string }>;

/** What running a call needs from outside. */
export type ToolHandles = Readonly<{
  /** the tools the thinker was offered, as they are now */
  tools(): readonly ToolSpec[];
  /** a call to each tool as this model writes one, shown in the answer to a call that could not be used */
  examples(): Readonly<Record<string, string>>;
  /** runs a call in the thinker's container -> what the tool said, and the file it read if it read one */
  inContainer: Tools;
  /** what `recall` asked for -> memory's answer: any words of its own (nothing came back; that memory was merged),
   * and the memories it brought back */
  recall(
    args: Call["args"],
    context: Context,
    stop: AbortSignal,
  ): Promise<{ text: string; memories: MemoryChunk[] | null }>;
  /** the memory the store keeps of a source just brought, to stand beside it; null: it has none. A message is asked
   * of by its own number ("C7" is 7) */
  memoryBeside(source: Source, context: Context, stop: AbortSignal): Promise<Memory | null>;
  /** what the cues of one reply bring to mind; null: nothing to show */
  memoryCued(cues: readonly Cue[], context: Context, stop: AbortSignal): Promise<View | null>;
  /** the other side: the speaker, or the chat itself (`in`) where the chat was begun with no speaker */
  other: OtherSide & { in: "internal_chat" | "chat" };
  /** writes a note in the thinker's container, and where its notes are kept there */
  writeNote: WriteNote;
  notesAt: string;
  /** how the thinker's context is drawn (a message opened is drawn as the rest is) */
  drawnAs: Config;
  now(): Temporal.Instant;
}>;

export function runCallWith(handles: ToolHandles) {
  return async (made: Call, context: Context, stop: AbortSignal): Promise<Ran> => {
    const call = withoutCue(made);
    const refusal = toTheChatItself(call, handles) ?? refusalOf(call, handles);
    const ran = refusal === null ? await run(call, context, handles, stop) : said(call, refusal.answer, handles.now());
    const brought = await broughtByCues(made, withResult(context, ran), handles, stop);
    return { ...ran, brought };
  };
}

/** The call checked before it is run: null if it may run, else the answer it gets instead (it names no tool the
 * thinker has, or its arguments do not fit that tool's parameters). */
function refusalOf(call: Call, { tools, examples }: ToolHandles): { answer: string } | null {
  const offered = tools();
  if (call.name !== "" && !offered.some((one) => one.name === call.name)) {
    return { answer: `Unknown tool: ${call.name}. Available tools: ${offered.map((one) => one.name).join(", ")}` };
  }
  const checked = checkedCall(call, offered, examples());
  return "answer" in checked ? checked : null;
}

/** A `discuss` with any field but its own, where it is with the speaker: the thinker trying to reach the chat itself
 * is told the speaker alone is there, which is more use to it than "not a field of this tool". */
function toTheChatItself(call: Call, { other }: ToolHandles): { answer: string } | null {
  const own = ["text", "to", "acknowledge"];
  const reaching =
    call.name === "discuss" && other.in === "internal_chat" && Object.keys(call.args).some((key) => !own.includes(key));
  return reaching ? { answer: prompt("discuss_to-chat") } : null;
}

/** A call that may run. Its own tools read its context or reach memory; every other call runs in its container. */
async function run(call: Call, context: Context, handles: ToolHandles, stop: AbortSignal): Promise<Did> {
  switch (call.name) {
    case "dismiss": {
      const { dismissed, answer } = dismiss(context, String(call.args["source"] ?? "").trim());
      return { ...said(call, answer, handles.now()), dismissed };
    }
    case "recall": {
      const recalled = await handles.recall(call.args, context, stop);
      return said(call, recalled.text, handles.now(), recalled.memories);
    }
    case "open": {
      const named = Array.isArray(call.args["ids"]) ? call.args["ids"].map(String) : [];
      const { opened, answer, each } = await open(
        context,
        named,
        handles.other.wholeMessages,
        handles.now(),
        handles.drawnAs,
      );
      if (opened.length === 0) {
        return said(call, answer, handles.now());
      }
      // what it gave is a source as any other tool's result is. With it come the memories kept of the messages it
      // opened, each that has one, in the result, each before its message
      const ids = opened.map((one) => `C${one.id}`).join(", ");
      const what = { is: "result" as const, attrs: { tool: call.name, arguments: ids } };
      const result = await held(call, what, answer, context, handles, stop);
      const memories: Memory[] = [];
      const parts: { text: string; memory: number | null }[] = [];
      for (const [at, one] of opened.entries()) {
        const message: Source = { ...result.result, is: "message", id: one.id, attrs: { in: one.in, from: one.from } };
        const kept = await handles.memoryBeside(message, context, stop);
        const fresh = kept !== null && !memories.some((had) => had.databaseId === kept.databaseId);
        if (fresh) {
          memories.push(kept);
        }
        parts.push({ text: each[at] ?? "", memory: fresh ? memories.length - 1 : null });
      }
      result.result.recalled = memories.length === 0 ? null : memories;
      result.result.parts = parts;
      return { ...result, opened: opened.map((one) => one.id) };
    }
    case "note": {
      const wrote = await note(call.args, handles.writeNote, handles.notesAt, stop);
      return "answer" in wrote
        ? said(call, wrote.answer, handles.now())
        : held(call, { is: "file", attrs: { path: wrote.path } }, wrote.text, context, handles, stop);
    }
    case "discuss":
    case "acknowledge": {
      const to = typeof call.args["to"] === "string" && call.args["to"] !== "" ? call.args["to"] : null;
      const asked: Discussion =
        call.name === "discuss"
          ? { tool: "discuss", text: textOf(call.args["text"]), to, acknowledging: call.args["acknowledge"] === true }
          : { tool: "acknowledge", text: "", to, acknowledging: true };
      const { answer, sent } = await discuss(context, asked, handles.other, handles.now(), handles.drawnAs);
      if (sent === null) {
        return said(call, answer, handles.now());
      }
      // what it sent is a source as any other tool's result is: the answer, then the message as it was sent, under
      // the id both sides know it by, so it can point at it later and it stays until dismissed
      const [message] = await handles.other.wholeMessages([sent]);
      const drawn = message === undefined ? [] : [xmlOf(asSent(renderOpened(message, handles.now(), handles.drawnAs)))];
      const what = { is: "result" as const, attrs: { tool: call.name, sent: `C${sent}` } };
      return held(call, what, [...drawn, ...(answer === "" ? [] : [answer])].join("\n"), context, handles, stop);
    }
    case "share":
      return said(call, await share(context, thingsNamed(call.args["to_share"]), handles.other), handles.now());
    default:
      return inContainer(call, context, handles, stop);
  }
}

/**
 * A call run in the container. Whatever it returned is a source the thinker now holds (an exit code and a long log are
 * what it brought in): the file it read, or else the call itself. The memory the store keeps of that source stands
 * beside it. The tool's own refusal (a file not there, a path it will not take) is no source: it is just what was said.
 */
async function inContainer(call: Call, context: Context, handles: ToolHandles, stop: AbortSignal): Promise<Did> {
  const got = await handles.inContainer(call, stop);
  if (got.refused) {
    return said(call, got.text, handles.now());
  }
  const met = got.brought?.source ?? resultSource(call);
  const what: Pick<Source, "is" | "attrs"> =
    met.kind === "file"
      ? { is: "file", attrs: { path: met.path } }
      : { is: "result", attrs: { tool: met.tool, arguments: JSON.stringify(met.arguments) } };
  return held(call, what, got.text, context, handles, stop);
}

/** A message drawn as one sent, not one opened: without when it was opened. */
const asSent = (message: XmlNode): XmlNode => ({
  ...message,
  attrs: message.attrs.filter(([name]) => name !== "opened"),
});

/** A result that is a source the thinker now holds: numbered, with the memory the store keeps of it beside it. */
async function held(
  call: Call,
  what: Pick<Source, "is" | "attrs">,
  text: string,
  context: Context,
  handles: ToolHandles,
  stop: AbortSignal,
): Promise<Did> {
  const source: Source = {
    ...what,
    id: numberFor(context, what),
    at: handles.now(),
    text,
    beside: null,
    dismissed: false,
  };
  // (what `open` gave has no memory of its own: a message it opened has, found by the message)
  const beside = holdsMessages(source) ? null : await handles.memoryBeside(source, context, stop);
  return {
    result: { kind: "result", callId: call.id, recalled: null, parts: null, ...source, beside },
    dismissed: [],
    opened: [],
  };
}

/** The number a source is held by: the one it has, where the thinker holds it already (a file read again); else the
 * lowest number nothing in its context holds. */
function numberFor(context: Context, { is, attrs }: Pick<Source, "is" | "attrs">): number {
  const same = (one: Source): boolean => one.is === is && JSON.stringify(one.attrs) === JSON.stringify(attrs);
  const held = [...context.sources, ...context.blocks.flatMap((block) => (block.kind === "result" ? [block] : []))];
  const already = held.find(same);
  if (already !== undefined) {
    return already.id;
  }
  let free = 1;
  while (context.ids.sources.has(free)) {
    free += 1;
  }
  return free;
}

/**
 * What the cues of a reply bring, fetched with the last of its calls so it is one look for the whole reply. `context`
 * is the context with that last call's result in.
 */
async function broughtByCues(made: Call, context: Context, handles: ToolHandles, stop: AbortSignal): Promise<View[]> {
  if (callsToRun(context).length > 0) {
    return [];
  }
  const cues = callsOfLastReply(context, made).flatMap((call) => {
    const cue = call.args["cue"];
    return takesCue(call.name) && typeof cue === "string" && cue.trim() !== ""
      ? [{ call: call.id, tool: call.name, cue }]
      : [];
  });
  const view = cues.length === 0 ? null : await handles.memoryCued(cues, context, stop);
  return view === null ? [] : [view];
}

/** The calls of the reply this call was made in: those that stand with it, with only the model's own words between. */
function callsOfLastReply(context: Context, made: Call): Call[] {
  const at = context.blocks.findIndex((block) => block.kind === "call" && block.id === made.id);
  const notOfReply = (block: Block): boolean =>
    block.kind !== "call" && block.kind !== "text" && block.kind !== "reasoning";
  const before = context.blocks.slice(0, at).findLastIndex(notOfReply);
  const after = context.blocks.findIndex((block, index) => index > at && notOfReply(block));
  return context.blocks
    .slice(before + 1, after === -1 ? undefined : after)
    .flatMap((block) => (block.kind === "call" ? [block] : []));
}

const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

/** What a `share` names: each id once, the first time it is named, with its note. */
function thingsNamed(given: unknown): { id: string; note: string }[] {
  const named = new Map<string, string>();
  for (const one of Array.isArray(given) ? given : []) {
    if (isObject(one) && typeof one["id"] === "string" && !named.has(one["id"])) {
      named.set(one["id"], textOf(one["note"]).trim());
    }
  }
  return [...named].map(([id, note]) => ({ id, note }));
}

/** The call without its `cue`, one written on a `dismiss` too: the call runs, and nothing is looked up for it. */
function withoutCue(call: Call): Call {
  if (!("cue" in call.args)) {
    return call;
  }
  const { cue: _cue, ...args } = call.args;
  return { ...call, args };
}

/** A result that is only what was said, with the memories it brought back where it is a `recall`'s: nothing the
 * thinker holds as a source. */
function said(call: Call, text: string, at: Temporal.Instant, recalled: MemoryChunk[] | null = null): Did {
  return {
    result: {
      kind: "result",
      callId: call.id,
      recalled,
      parts: null,
      id: 0,
      is: null,
      attrs: {},
      at,
      text,
      beside: null,
      dismissed: false,
    },
    dismissed: [],
    opened: [],
  };
}
