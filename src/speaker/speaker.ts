/**
 * The speaker's loop, on its own context (`context.ts`). Each pass does one thing, chosen from where the context
 * stands, so a stop can land between any two and the speaker carries on from exactly there:
 *
 *   rest      nothing to do: wait for something to arrive, or for its `wait`'s timeout
 *   summary   a summary is owed for turns let go: one part of it is made
 *   call      its last reply made a call not yet run: it is run
 *   room      its request has grown past the cap: it may dismiss, then its oldest turns are let go
 *   speak     what arrived is put in, and its model is asked for one reply
 *
 * A turn begins where something arrived (or a `wait` timed out) and runs until the speaker rests.
 */

import { createHash } from "node:crypto";
import type { Channel } from "../lib/channel.ts";
import { instantOf } from "../lib/dates.ts";
import { type Ended, endedOn } from "../lib/ended.ts";
import { realMs } from "../lib/time-scale.ts";
import { countTokens } from "../lib/tokens.ts";
import { logFor } from "../log/log.ts";
import type { Notification } from "../shared/context/types.ts";
import { type Message, replyingTo, textOf } from "../shared/messages.ts";
import type { Reply, ToolCall } from "../shared/model.ts";
import type { Instructions, ModelMessage, Request } from "../shared/request.ts";
import { prompt as sharedPrompt } from "../shared/tools/prompts.ts";
import { replyMessages, type SpeakerBlock, type SpeakerContext, toSpeakerMessages } from "./context.ts";
import { prompt } from "./prompts.ts";
import { runCall, type SpeakerToolHandles } from "./run-call.ts";

const log = logFor("speaker");

/** Past this many tokens room is made (the cap is soft: what it holds and has not dismissed stays); about how big that
 * leaves the request where it can; and how much it grows after before room is made again. The code's numbers; no model
 * is told them. */
const CAP = 400_000;
const DOWN_TO = 100_000;
const GROWS_BY = 50_000;
/** The most the clean-up is asked at: past it the request may not fit its model, so turns are let go first. */
const CLEANS_UP_WITHIN = 900_000;
/** Past this many tokens let go, the summary is made in two halves, each by the same rule. */
const SUMMARY_SPLIT = 500_000;
/** The least a wait's timeout is taken as, in seconds (each wake is a call on the speaker's model). */
const LEAST_TIMEOUT = 60;
/** The longest a timer is set for at once (2^31 - 1 ms). */
const MAX_TIMER_MS = 2_147_483_647;

export type SpeakerHandles = Readonly<{
  /** where its requests go: its turns, and the clean-up before room is made (one model behind both) */
  models: Readonly<{
    speak: (request: Request, stop: AbortSignal) => Promise<Reply>;
    cleanUp: (request: Request, stop: AbortSignal) => Promise<Reply>;
  }>;
  /** its instructions and tools, read fresh for every turn */
  instructions: () => Instructions;
  /** what arrives for it: the chat's messages, and the thinker's */
  inbox: Channel<Message>;
  tools: SpeakerToolHandles;
  /** a short account of turns let go, after the account of those let go before */
  summarise: (before: string | null, letGo: readonly SpeakerBlock[], stop: AbortSignal) => Promise<string>;
  /** shown the context as it starts and after each step (the run's save); nothing waits on it */
  saw: (context: SpeakerContext) => void;
  stop: AbortSignal;
}>;

export function freshSpeaker(): SpeakerContext {
  return {
    sources: [],
    messages: [],
    summary: null,
    blocks: [],
    had: [],
    forwarded: [],
    acknowledged: [],
    dismissed: [],
    sentWith: null,
    owed: null,
  };
}

export async function speaker(
  from: SpeakerContext,
  handles: SpeakerHandles,
): Promise<{ context: SpeakerContext; ended: Ended }> {
  const { inbox, stop } = handles;
  let context = from;
  handles.saw(context);
  // a wait's timeout is that wait's alone and is not saved: carried on, the wait it was resting on has none
  const timer: { spent: string | null; running: string | null; at: number } = {
    spent: lastWait(context)?.id ?? null,
    running: null,
    at: 0,
  };
  let woken: number | null = null;

  try {
    while (!stop.aborted) {
      if (resting(context) && !inbox.has() && woken === null) {
        const wait = lastWait(context);
        const seconds = wait === undefined ? undefined : timeoutOf(wait);
        if (wait === undefined || seconds === undefined || timer.spent === wait.id) {
          await log.during("at rest", {}, () => inbox.arrival(stop));
          continue;
        }
        if (timer.running !== wait.id) {
          timer.running = wait.id;
          timer.at = Date.now() + realMs(seconds);
        }
        const left = timer.at - Date.now();
        if (left > 0) {
          const timeout = AbortSignal.timeout(Math.min(left, MAX_TIMER_MS));
          await log.during("at rest", { seconds: left / 1000 }, () => inbox.arrival(AbortSignal.any([stop, timeout])));
          continue;
        }
        timer.spent = wait.id;
        woken = seconds;
        log.happened("its wait timed out", { seconds });
        continue;
      }

      // one of these, in this order. Each gives back the context only once it has finished, so if one throws, the
      // context is as it stood before it began
      const call = pendingCall(context);
      const now = context;
      if (now.owed !== null) {
        const { owed } = now;
        context = await log.during(
          "summarising what it let go",
          {},
          () => summarised(now, owed, handles),
          ({ summary }) => ({ summary }),
        );
      } else if (call !== undefined) {
        context = await log.during(
          "running a call",
          { tool: call.name, arguments: call.args, call: call.id },
          () => runCall(now, call, handles.tools, stop),
          (after) => ({ result: resultOf(after, call.id) }),
        );
      } else if (roomDue(now, handles.instructions())) {
        context = await log.during(
          "making room",
          { size: sizeOf(now, handles.instructions()) },
          () => roomMade(now, handles),
          (after) => ({ size: sizeOf(after, handles.instructions()) }),
        );
      } else {
        const timedOut = woken;
        context = await log.during(
          "speaking",
          {},
          () => speak(now, handles, timedOut),
          (after) => ({ reply: lastReply(after) }),
        );
        woken = null;
      }
      handles.saw(context);
    }
  } catch (error) {
    return { context, ended: stop.aborted ? { why: "stopped" } : endedOn(error) };
  }
  return { context, ended: { why: "stopped" } };
}

// -- where it stands ----------------------------------------------------------------------------------------------------

const lastReply = (context: SpeakerContext): Reply | undefined =>
  context.blocks.findLast((block) => block.kind === "reply")?.reply;

/** What a call gave, as the log keeps it. */
function resultOf(context: SpeakerContext, callId: string): Readonly<Record<string, unknown>> | null {
  const result = context.blocks.findLast((block) => block.kind === "result" && block.callId === callId);
  return result?.kind === "result"
    ? { text: result.text, is: result.is, ...(result.is === null ? {} : { source: `S${result.id}` }) }
    : null;
}

/** The first call of its last reply that has no result yet. */
export function pendingCall(context: SpeakerContext): ToolCall | undefined {
  const at = context.blocks.findLastIndex((block) => block.kind === "reply");
  const answered = new Set(
    context.blocks.slice(at + 1).flatMap((block) => (block.kind === "result" ? [block.callId] : [])),
  );
  return lastReply(context)?.calls.find((call) => !answered.has(call.id));
}

/** At rest: it has not spoken yet, or its last reply made no call, or waited and every call of it is answered. */
export function resting(context: SpeakerContext): boolean {
  const reply = lastReply(context);
  if (reply === undefined || reply.calls.length === 0) {
    return true;
  }
  return pendingCall(context) === undefined && reply.calls.some((call) => call.name === "wait");
}

const lastWait = (context: SpeakerContext): ToolCall | undefined =>
  lastReply(context)?.calls.find((call) => call.name === "wait");

/** The seconds a wait is woken after, if it asked: what it asked, or `LEAST_TIMEOUT` where it asked for less. */
function timeoutOf(wait: ToolCall): number | undefined {
  const value = wait.args["timeout"];
  return typeof value === "number" ? Math.max(value, LEAST_TIMEOUT) : undefined;
}

// -- speak --------------------------------------------------------------------------------------------------------------

/** What arrived is put in (or, with nothing, that its wait's timeout woke it), then one reply. */
async function speak(context: SpeakerContext, handles: SpeakerHandles, woken: number | null): Promise<SpeakerContext> {
  const { models, instructions, inbox, stop } = handles;
  const arrived = inbox.take();
  let now = context;
  if (arrived.length > 0) {
    now = withArrived(now, arrived);
  } else if (woken !== null) {
    now = { ...now, blocks: [...now.blocks, { kind: "timed out", seconds: woken }] };
  }
  const told = instructions();
  now = sending(now, told);
  // (what it took waits again where the call does not finish: the context goes back to before it)
  const reply = await models
    .speak({ messages: toSpeakerMessages(told, now), tools: told.tools }, stop)
    .catch((error: unknown) => {
      inbox.putBack(arrived);
      throw error;
    });
  // a reply cut at its length limit is never run, nothing of it sent: the turn fails there, and carried on the same
  // request is made again
  if (reply.stopped === "length") {
    inbox.putBack(arrived);
    throw new Error(
      "the speaker's turn failed: a round of it was cut at its length limit, so nothing of that round was sent",
    );
  }
  return { ...now, blocks: [...now.blocks, { kind: "reply", reply, bare: false }] };
}

/** What arrived, in the order it came: messages and thumbs up together, a thing shared and the thinker's stop each
 * by itself. Each message is one the speaker has now had. */
export function withArrived(context: SpeakerContext, arrived: readonly Message[]): SpeakerContext {
  const blocks = [...context.blocks];
  const had = [...context.had];
  for (const message of arrived) {
    if (message.kind === "rested") {
      blocks.push({ kind: "stopped", text: message.text });
      continue;
    }
    if (message.kind === "message" && message.shared !== undefined) {
      const things = message.shared.things.flatMap((one) =>
        one.kind === "message" && one.part !== undefined
          ? [
              {
                id: one.cid,
                is: one.part.kind,
                attrs: Object.fromEntries(one.part.attrs),
                note: one.part.note,
                text: one.text,
              },
            ]
          : [],
      );
      blocks.push({ kind: "shared", things });
      continue;
    }
    const number = Number(message.cid.slice(1));
    const word: Notification = {
      id: number,
      acknowledges:
        message.kind === "acknowledged" && message.toCid !== undefined ? Number(message.toCid.slice(1)) : null,
      in: message.in,
      from: message.from,
      sent: instantOf(message.at),
      start: textOf(message),
      partial: false,
      opened: true,
      ...replyingTo(message),
    };
    const last = blocks.at(-1);
    if (last?.kind === "arrived") {
      blocks[blocks.length - 1] = { ...last, of: [...last.of, word] };
    } else {
      blocks.push({ kind: "arrived", of: [word] });
    }
    had.push(number);
  }
  return { ...context, blocks, had };
}

/** The context as a request is about to go out: where the instructions or the tools differ from those the last
 * request was sent with, every reply made so far goes back bare. */
function sending(context: SpeakerContext, told: Instructions): SpeakerContext {
  const digest = createHash("sha256")
    .update(JSON.stringify([told.text, told.tools]))
    .digest("hex");
  const changed = context.sentWith !== null && context.sentWith !== digest;
  return { ...(changed ? bared(context) : context), sentWith: digest };
}

const bared = (context: SpeakerContext): SpeakerContext => ({
  ...context,
  blocks: context.blocks.map((block) => (block.kind === "reply" ? { ...block, bare: true } : block)),
});

// -- room ---------------------------------------------------------------------------------------------------------------

/** How big its request is, in tokens: everything that is sent, a reply in its provider's own form where that is the longer
 * (what it keeps of its reasoning is in it). */
const sizeOf = (context: SpeakerContext, told: Instructions): number =>
  countTokens(
    JSON.stringify([
      toSpeakerMessages(told, context).map((one) => {
        if (one.role !== "assistant") {
          return one.content;
        }
        const plain = [one.content, one.calls];
        const native = one.native ?? "";
        return JSON.stringify(native).length > JSON.stringify(plain).length ? native : plain;
      }),
      told.tools,
    ]),
  );

/** The blocks in turns: a turn begins where something arrived. */
function turnsOf(blocks: readonly SpeakerBlock[]): SpeakerBlock[][] {
  const turns: SpeakerBlock[][] = [];
  for (const block of blocks) {
    const begins = block.kind !== "reply" && block.kind !== "result";
    const last = turns.at(-1);
    // (what arrives together, one after another, begins one turn)
    const stillArriving = last?.every((one) => one.kind !== "reply" && one.kind !== "result") ?? false;
    if (last === undefined || (begins && !stillArriving)) {
      turns.push([block]);
    } else {
      last.push(block);
    }
  }
  return turns;
}

/** The context with its oldest `count` turns let go: what they held that it still has (a source, a message, not
 * dismissed) is kept at the front, what it dismissed leaves, and every reply kept goes back bare from now on. */
function without(context: SpeakerContext, count: number): { kept: SpeakerContext; gone: SpeakerBlock[][] } {
  const turns = turnsOf(context.blocks);
  const gone = turns.slice(0, count);
  const going = gone.flat();
  const sources = [
    ...context.sources,
    ...going.flatMap((block) => {
      if (block.kind !== "result" || block.is === null) {
        return [];
      }
      const { kind: _kind, callId: _callId, recalled: _recalled, parts: _parts, ...source } = block;
      return [source];
    }),
  ].filter((one) => !one.dismissed);
  const messages = [
    ...context.messages,
    ...going.flatMap((block) => (block.kind === "arrived" ? block.of.filter((one) => one.acknowledges === null) : [])),
  ].filter((one) => !context.dismissed.includes(one.id));
  const kept = bared({ ...context, sources, messages, blocks: turns.slice(count).flat() });
  return { kept, gone };
}

/** How many of its oldest turns leave so the request fits within `DOWN_TO`: never the newest. */
function leaving(context: SpeakerContext, told: Instructions): number {
  const turns = turnsOf(context.blocks).length;
  let count = 0;
  while (count < turns - 1 && sizeOf(without(context, count).kept, told) > DOWN_TO) {
    count += 1;
  }
  return count;
}

/** Room is due when the request is past `CAP`, and has grown by `GROWS_BY` since room was last made. */
function roomDue(context: SpeakerContext, told: Instructions): boolean {
  const size = sizeOf(context, told);
  return size > CAP && size - (context.roomMadeAt ?? 0) >= GROWS_BY;
}

/**
 * Room made: it is asked what it is done with, then its oldest turns are let go. One too big to be asked has its turns
 * let go first; where it can be asked after that, room is due again at once.
 */
async function roomMade(context: SpeakerContext, handles: SpeakerHandles): Promise<SpeakerContext> {
  const told = handles.instructions();
  const asked = sizeOf(context, told) <= CLEANS_UP_WITHIN;
  const after = letGo(asked ? await cleanUp(context, handles) : context, told);
  const size = sizeOf(after, told);
  return { ...after, roomMadeAt: !asked && size <= CLEANS_UP_WITHIN ? 0 : size };
}

/** Its oldest turns let go, their summary owed. */
function letGo(context: SpeakerContext, told: Instructions): SpeakerContext {
  const { kept, gone } = without(context, leaving(context, told));
  return gone.length === 0 ? kept : { ...kept, owed: { before: context.summary, parts: summaryParts(gone) } };
}

/** The turns let go, in the parts their summary is made in, oldest first: whole, or past `SUMMARY_SPLIT` cut in two
 * at the turn nearest their middle, each part by the same rule. A single turn is never cut. */
function summaryParts(gone: readonly SpeakerBlock[][]): SpeakerBlock[][] {
  const tokens = (turns: readonly SpeakerBlock[][]): number => countTokens(JSON.stringify(turns));
  if (gone.length < 2 || tokens(gone) <= SUMMARY_SPLIT) {
    return [gone.flat()];
  }
  const half = tokens(gone) / 2;
  let at = 1;
  while (at < gone.length - 1 && tokens(gone.slice(0, at + 1)) <= half) {
    at += 1;
  }
  return [...summaryParts(gone.slice(0, at)), ...summaryParts(gone.slice(at))];
}

/** One part of the summary owed, on the summary before it; the last part's stands at the front. A failure leaves it
 * owed: carried on, only it is made again. */
async function summarised(
  context: SpeakerContext,
  owed: NonNullable<SpeakerContext["owed"]>,
  { summarise, stop }: SpeakerHandles,
): Promise<SpeakerContext> {
  const [part = [], ...rest] = owed.parts;
  const summary = await summarise(owed.before, part, stop);
  return rest.length === 0
    ? { ...context, summary, owed: null }
    : { ...context, owed: { before: summary, parts: rest } };
}

/**
 * The clean-up before room is made: the speaker is told room is about to be made and may only dismiss. Each dismiss
 * is run and answered as ever; any other call is not run, and is answered so, and it is asked again. A reply with no
 * call ends it, and so does one that waits. Nothing of it is kept but what it dismissed.
 */
async function cleanUp(context: SpeakerContext, handles: SpeakerHandles): Promise<SpeakerContext> {
  const told = handles.instructions();
  let now = sending(context, told);
  const since: ModelMessage[] = [];
  while (true) {
    const request = { messages: toSpeakerMessages(told, now, prompt("pause"), since), tools: told.tools };
    const reply = await handles.models.cleanUp(request, handles.stop);
    since.push(...replyMessages(reply, false));
    for (const call of reply.calls) {
      let answer = sharedPrompt("cleanup_not-run", { tool: call.name });
      if (call.name === "dismiss") {
        // (run as ever, its result taken as the answer and not kept in the context)
        const ran = await runCall(now, call, handles.tools, handles.stop);
        const result = ran.blocks.at(-1);
        answer = result?.kind === "result" ? result.text : answer;
        now = { ...ran, blocks: ran.blocks.slice(0, -1) };
      }
      since.push({ role: "tool", callId: call.id, content: answer });
    }
    if (reply.calls.length === 0 || reply.calls.some((call) => call.name === "wait")) {
      return now;
    }
  }
}
