/**
 * The run's messages: the chat with the person, and the thinker and the speaker's own exchange. All of
 * it is kept here: every message and its number, what waits in each side's inbox, which ones the thinker has had, and
 * the files they are written to. A side is given its own end (`thinker`, `speaker`) and nothing else.
 *
 *   messages.jsonl     every message of the run, whichever chat it is in, a line each: each with its number
 *   chat.jsonl         the chat with the person, shared with the console (`chat.ts`)
 *   <side>/chat, ...   the chats as each side reads them back in its home (`transcripts.ts`)
 *
 * A chat may be shared with other harnesses, each a run of its own. What this one says in the chat is put in each of
 * theirs too, under its name there, and what they say is put in this one's: each reads it as it reads a person's line.
 * A message has the same number for all of them (`Numbers`, `shared/messages.ts`): whoever sends it gives it.
 *
 * In a run with no speaker the thinker's end reaches the chat itself: the person's lines come to it, and what it says
 * goes into the chat.
 */

import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SharedChat } from "../config.ts";
import { Channel } from "../lib/channel.ts";
import { instantOf, machineNow } from "../lib/dates.ts";
import type { Ended } from "../lib/ended.ts";
import { textStartOf } from "../lib/text.ts";
import { logFor } from "../log/log.ts";
import type { Notification, OpenedMessage } from "../shared/context/types.ts";
import {
  type Body,
  type Message,
  nextNumber,
  numberOf,
  replyingTo,
  runsOwn,
  textOf,
  type Unnumbered,
} from "../shared/messages.ts";
import { openedOf } from "../shared/opened.ts";
import { lineOf, theirLine, watchChat } from "./chat.ts";
import { type FilesHold, type Item, transcripts } from "./transcripts.ts";

/** How much of a message its notification shows, in characters. */
const NOTICE_START = 50;

const log = logFor("messages");

/** What a save keeps of the messages; the messages themselves are in `messages.jsonl`. */
export type SavedMessages = Readonly<{
  /** what waits in each side's inbox */
  waiting: Readonly<{ thinker: readonly Message[]; speaker: readonly Message[] }>;
  /** how far into `chat.jsonl` the run has read */
  chatAt: number;
  /** whether the run had a speaker */
  withSpeaker: boolean;
  /** what each side's chat files hold */
  filesHold: FilesHold;
  /** how many things shared have been given an id ("X3") */
  shares: number;
  /** the messages the thinker has had word of or sent, and those it has acknowledged, by number ("C7" is 7) */
  thinkerHad: Readonly<{ messages: readonly number[]; acknowledged: readonly number[] }>;
}>;

export const freshMessages = (withSpeaker: boolean): SavedMessages => ({
  waiting: { thinker: [], speaker: [] },
  chatAt: 0,
  withSpeaker,
  filesHold: { thinker: [], speaker: [] },
  shares: 0,
  thinkerHad: { messages: [], acknowledged: [] },
});

export type Messages = ReturnType<typeof openMessages>;

/** `changed`: told each time what a save keeps of the messages has changed. */
export function openMessages(
  {
    run,
    withSpeaker,
    shared,
    changed,
  }: { run: string; withSpeaker: boolean; shared: SharedChat | null; changed: () => void },
  from: SavedMessages,
) {
  // -- every message, by its number -----------------------------------------------------------------------------------
  const listFile = join(run, "messages.jsonl");
  const kept = existsSync(listFile)
    ? readFileSync(listFile, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Message) // cast: a line as written just below
    : [];
  const list = new Map(kept.map((one) => [numberOf(one), one]));
  const byId = new Map(kept.map((one) => [one.id, one]));
  let highest = Math.max(0, ...list.keys());
  /** A message given its number, where its sender has not, and written down, in one step. */
  const numbered = (message: Unnumbered & { cid?: string }): Message => {
    const cid = message.cid ?? `C${nextNumber(highest, shared?.numbers ?? null)}`;
    const whole = { ...message, cid } as Message; // cast: every part of a message, and its cid
    list.set(numberOf(whole), whole);
    byId.set(whole.id, whole);
    highest = Math.max(highest, numberOf(whole));
    appendFileSync(listFile, `${JSON.stringify(whole)}\n`);
    return whole;
  };
  const made = (into: Message["in"], sender: string, body: Body): Message =>
    numbered({ id: crypto.randomUUID(), in: into, from: sender, at: machineNow(), ...body });
  /** The message with this number ("C7" is 7); undefined: there is none. */
  const messageOf = (number: number): Message | undefined => list.get(number);

  // -- the files, and the inboxes -------------------------------------------------------------------------------------
  const chatFile = join(run, "chat.jsonl");
  closeSync(openSync(chatFile, "a"));
  const homes = { thinker: join(run, "thinker"), speaker: join(run, "speaker") };
  mkdirSync(homes.thinker, { recursive: true });
  mkdirSync(homes.speaker, { recursive: true });
  const files = transcripts(homes, from.filesHold, !withSpeaker);

  // a person's line left waiting for a side no longer in the chat (the speaker switched on or off since the run
  // stopped) goes to the side that is
  const persons = (one: Message): boolean =>
    one.in === "chat" && !runsOwn(one) && one.kind === "message" && one.shared === undefined;
  const moving =
    from.withSpeaker === withSpeaker ? [] : (withSpeaker ? from.waiting.thinker : from.waiting.speaker).filter(persons);
  const inboxOf = (side: "thinker" | "speaker"): Channel<Message> =>
    new Channel<Message>(
      (message) => {
        files.reached(side, message);
        log.happened(`a message reached the ${side}`, { message });
        changed();
      },
      from.waiting[side].filter((one) => !moving.includes(one)),
      // (a thumbs up in the chat, which can only be another harness's, waits for the next thing said, so that two of
      // them can let an exchange end)
      (message) => !(message.in === "chat" && message.kind === "acknowledged"),
    );
  const toThinker = inboxOf("thinker");
  const toSpeaker = inboxOf("speaker");
  const fromPerson = withSpeaker ? toSpeaker : toThinker;
  for (const one of moving) {
    fromPerson.send(one);
  }

  /** A line of the run's own put in the chat. */
  const intoChat = (message: Message): Message => {
    appendFileSync(chatFile, lineOf(message));
    if (message.kind !== "rested") {
      for (const other of shared?.with ?? []) {
        appendFileSync(join(other.run, "chat.jsonl"), theirLine(message, shared?.name ?? ""));
      }
    }
    log.happened("a message was put in the chat", { message });
    return message;
  };

  // -- the thinker's end ----------------------------------------------------------------------------------------------
  /** the chat the thinker speaks in */
  const into: Message["in"] = withSpeaker ? "internal_chat" : "chat";
  const had = new Set(from.thinkerHad.messages);
  const acknowledged = new Set(from.thinkerHad.acknowledged);
  let shares = from.shares;

  const fromThinker = (message: Message): void => {
    if (withSpeaker) {
      toSpeaker.send(message);
      return;
    }
    intoChat(message);
    files.reached("thinker", message);
    changed();
  };
  const pointedAt = (number: number | null): { to?: string; toCid?: string } => {
    const one = number !== null && had.has(number) ? messageOf(number) : undefined;
    return one === undefined ? {} : { to: one.id, toCid: one.cid };
  };
  /** Word of a message as it reaches the thinker; one shown whole as it arrives is opened then. */
  const wordOf = (message: Message): Notification => {
    had.add(numberOf(message));
    return noticeOf(message);
  };

  const thinker = {
    in: into,
    /** word of every message that has arrived, taken; kept as waiting in a save until `kept` */
    arrived: (): Notification[] => toThinker.take().map(wordOf),
    kept: () => toThinker.kept(),
    arrival: (stop: AbortSignal): Promise<void> => toThinker.arrival(stop),

    /** says something, pointing at a message where `to` is one it has had -> the number of the message sent */
    say(text: string, to: number | null): number {
      const message = made(into, "thinker", { kind: "message", text, ...pointedAt(to) });
      fromThinker(message);
      had.add(numberOf(message));
      return numberOf(message);
    },
    /** a thumbs up on a message */
    acknowledge(number: number): void {
      acknowledged.add(number);
      const { to, toCid } = pointedAt(number);
      if (to !== undefined && toCid !== undefined) {
        fromThinker(made(into, "thinker", { kind: "acknowledged", to, toCid }));
      }
    },
    acknowledged: (number: number): boolean => acknowledged.has(number),
    /** sends these things as one notification -> the id each is known by from then on */
    share(things: readonly Shared[]): string[] {
      const head = { in: "internal_chat", from: "thinker", at: machineNow(), kind: "message" } as const;
      const parts = things.map(({ is, attrs, note, text }): Message => {
        shares += 1;
        const part = { kind: is, attrs: Object.entries(attrs), note };
        return { ...head, id: crypto.randomUUID(), cid: `X${shares}`, text, part };
      });
      // (no message of a chat: it has no text and no number)
      fromThinker({ ...head, id: crypto.randomUUID(), cid: "", text: "", shared: { things: parts } });
      return parts.map((one) => one.cid);
    },
    /** the messages with these numbers, whole; one it has never had is left out */
    wholeMessages: async (numbers: readonly number[]): Promise<OpenedMessage[]> =>
      numbers.flatMap((number) => (had.has(number) ? (messageOf(number) ?? []) : [])).map(openedOf),
    /** it came to rest, with what its last reply said, exactly as it said it */
    rested(text: string): void {
      const head = { id: crypto.randomUUID(), cid: "", in: into, from: "thinker", at: machineNow() };
      fromThinker({ ...head, kind: "rested", text });
    },
  };

  // -- the speaker's end ----------------------------------------------------------------------------------------------
  const inChat = (body: Exclude<Body, { kind: "rested" }>): Message => {
    const message = intoChat(made("chat", "speaker", body));
    files.sent(message as Item); // cast: made from a body that is not `rested`
    return message;
  };
  type Pointed = Readonly<{ id: string; cid: string }>;
  const speaker = {
    inbox: toSpeaker,
    /** says something to the thinker, or gives a message of its a thumbs up -> the message sent */
    toThinker(body: Body): Message {
      const message = made("internal_chat", "speaker", body);
      toThinker.send(message);
      return message;
    },
    /** passes a message of the chat on to the thinker, as itself */
    forward: (message: Message): void => toThinker.send(message),
    /** the chat with the person; `to`, the message replied to or given a thumbs up */
    chat: {
      reply: (text: string, to?: Pointed): Message =>
        inChat({ kind: "message", text, ...(to === undefined ? {} : { to: to.id, toCid: to.cid }) }),
      acknowledge: (to: Pointed): Message => inChat({ kind: "acknowledged", to: to.id, toCid: to.cid }),
    },
  };

  /** A line of the chat's with the number of what it points at. null: a thumbs up on what was said before this harness
   * was in the chat, which is about nothing it knows. */
  const pointing = (line: Unnumbered & { cid?: string }): (Unnumbered & { cid?: string }) | null => {
    if (line.kind === "rested" || line.to === undefined || line.toCid !== undefined) {
      return line;
    }
    const about = byId.get(line.to);
    return about !== undefined ? { ...line, toCid: about.cid } : line.kind === "acknowledged" ? null : line;
  };

  let chatAt = from.chatAt;
  return {
    messageOf,
    thinker,
    speaker,
    /** what others say in the chat, read from the chat's file as they come, until the stop */
    watcher: {
      async run(stop: AbortSignal): Promise<Ended> {
        const { failed } = await watchChat(chatFile, chatAt, stop, (line, at) => {
          if (line !== null) {
            const taken = pointing(line);
            if (taken !== null) {
              fromPerson.send(numbered(taken));
            }
          }
          chatAt = at;
        });
        return failed === undefined ? { why: "stopped" } : { why: "failed", error: failed };
      },
    },
    state: (): SavedMessages => ({
      waiting: { thinker: toThinker.held(), speaker: toSpeaker.held() },
      chatAt,
      withSpeaker,
      filesHold: files.hold(),
      shares,
      thinkerHad: { messages: [...had], acknowledged: [...acknowledged] },
    }),
  };
}

/** A message as the thinker is told of it: one shown whole as it arrives is opened then. */
export function noticeOf(message: Message): Notification {
  const begins = textStartOf(textOf(message), NOTICE_START);
  return {
    id: numberOf(message),
    acknowledges:
      message.kind === "acknowledged" && message.toCid !== undefined ? Number(message.toCid.slice(1)) : null,
    in: message.in,
    from: message.from,
    sent: instantOf(message.at),
    start: begins.text,
    partial: begins.partial,
    opened: !begins.partial,
    ...(begins.partial ? {} : replyingTo(message)),
  };
}

/** A thing the thinker shares: what it is and its attributes, its text as it was shown it, and why it is shared. */
type Shared = Readonly<{ is: string; attrs: Readonly<Record<string, string>>; note: string; text: string }>;
