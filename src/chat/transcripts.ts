/**
 * The two chats as files in each side's home (so a side can look back through a chat once it has left its
 * view, with its ordinary tools): `chat`, the chat with the person, and `internal_chat`, the thinker and the speaker's
 * own exchange. Each side meets them as `~/chat` and `~/internal_chat`, read-only (`container/container.ts`). The run
 * writes each item as it passes: into a side's files what reaches it and what it sends, so the thinker's `chat` holds
 * the chat items forwarded to it, and the speaker's the whole chat.
 *
 * The form: each item as every view draws a message (`shared/opened.ts`, `messageDrawn`), one after another, a
 * line each:
 *
 *     <message id="C1" in="chat" from="Sam" sent="Mon 5 Jan 2026, 08:00">the text, as sent</message>
 *     <message id="C2" in="chat" from="speaker" sent="Mon 5 Jan 2026, 08:02" to="C1">the text, as sent</message>
 *     <acknowledged id="C2" in="chat" from="thinker" sent="Mon 5 Jan 2026, 08:03"/>
 *
 * Each item is shown by its own id, the one every view shows it by (`cid`, `shared/messages.ts`): the same in every
 * file that holds it, and a tool takes it. An item that points at another names it by that id (`to`, or `about` in the
 * internal chat) where the side's own files hold that one; left out where they do not (a chat item not forwarded to the
 * thinker). What only a view adds is left out (`passed_to`, the speaker's words for recall).
 */
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../shared/context/types.ts";
import type { Message } from "../shared/messages.ts";
import { messageDrawn } from "../shared/opened.ts";

type Side = "thinker" | "speaker";

// (a chat's file holds each message as every view draws one)
const DRAWN_AS: Config = { idName: "id", apart: false, everyLearnedAt: false, callHandles: false };

/** An item of either chat: the thinker coming to rest is in neither. */
export type Item = Exclude<Message, { kind: "rested" }>;

/** What each side's files hold, by id, as a run saves it: for what an item written later may point at. */
export type FilesHold = Readonly<Record<Side, readonly string[]>>;

const OTHER: Readonly<Record<Side, Side>> = { thinker: "speaker", speaker: "thinker" };

/**
 * Each side's transcripts, in its home on this machine; `from`, what the files of a run carried on hold. `noSpeaker`:
 * the run has no speaker, and each chat item that reaches the thinker is written to the speaker's `chat`
 * as well, so a speaker switched on for a later run finds there the chat so far. An item a side's files hold already
 * is not written to them again (one moved from one side's inbox to the other's as the speaker is switched:
 * `messages.ts`).
 */
export function transcripts(homes: Readonly<Record<Side, string>>, from?: FilesHold, noSpeaker = false) {
  const held: Record<Side, Set<string>> = { thinker: new Set(from?.thinker), speaker: new Set(from?.speaker) };

  const write = (side: Side, item: Item): void => {
    if (held[side].has(item.cid)) {
      return;
    }
    // (what it points at is said only where this side's files hold that one)
    const pointing = item.toCid !== undefined && held[side].has(item.toCid);
    held[side].add(item.cid);
    // (without the speaker's words for recall a forward put on it: a view's)
    const { recall: _, ...message } = item;
    appendFileSync(join(homes[side], item.in), `${messageDrawn(message, DRAWN_AS, pointing)}\n`);
  };

  return {
    /**
     * A message sent into `side`'s inbox: written to its files, and to the sender's where it is their own in the
     * internal chat (a chat item forwarded is already in the speaker's). The thinker coming to rest is in neither chat.
     */
    reached: (side: Side, message: Message): void => {
      // (nor is a notification of things shared: no message of a chat; what it held is kept by both
      // sides and given by `open`)
      if (message.kind === "rested" || (message.kind === "message" && message.shared !== undefined)) {
        return;
      }
      write(side, message);
      if (message.in === "internal_chat" || (noSpeaker && side === "thinker")) {
        write(OTHER[side], message);
      }
    },
    /** A speaker's reply or thumbs up put in the chat: written to its own `chat`. */
    sent: (message: Item): void => write("speaker", message),
    /** What each side's files hold now, for the run to save. */
    hold: (): FilesHold => ({ thinker: [...held.thinker], speaker: [...held.speaker] }),
  };
}
