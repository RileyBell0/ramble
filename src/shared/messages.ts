/**
 * What goes between the loops through their channels: one shape both ways. Each loop's inbox takes messages in the
 * order they came, each saying which of the two chats it belongs to (the chat with the person, or the internal chat
 * between the thinker and the speaker), who sent it and when, and its own id.
 */

/** What every message says of itself. */
type Head = {
  /**
   * Its own id, like no other's anywhere: the chat's for a person's message, one made as it is sent for the thinker's
   * and the speaker's. What the store and the chat's file know it by; no model is shown it.
   */
  id: string;
  /**
   * The id every view and chat file shows it by: "C" and a number, given once as it is made or first read
   * (`chat/messages.ts`), the same for both sides and for every harness that shares the chat, never changed and never
   * given again in the run. "C" is a chat message's alone, either chat's: each thing shared is known by an id of its own
   * kind ("X" and a number). A notification of things shared has none ("").
   */
  cid: string;
  in: "chat" | "internal_chat";
  /** Who sent it: a person's name in the chat, or "thinker" or "speaker". */
  from: string;
  /** When it was sent, in seconds. */
  at: number;
};

/** What a message is. */
export type Body =
  | {
      kind: "message";
      text: string;
      /** The message it points at, by that message's own id: as an acknowledgement's `to`. */
      to?: string;
      /** The `cid` of the message it points at, where its sender knew it. */
      toCid?: string;
      /** The speaker's suggestion of what to recall, shown only when the message is opened. */
      recall?: string;
      /**
       * A notification of things shared (`share`, `thinker/discuss.ts`): each thing its sharer passed across, in the
       * order named. It is no message of either chat: it has no text and no id (`cid` is ""), only each thing in it has.
       */
      shared?: Readonly<{ things: readonly Message[] }>;
      /**
       * One thing shared, exactly as its sharer was shown it: `text` is what its element held, as shown (escaped as
       * there); `kind` and `attrs` are its element's name and own attributes (a file's path, a result's tool and
       * arguments, when it was read; a message's id, sender and time); `note`, the sharer's words on why it is shared.
       * Its `cid` is "X" and a number of the shared things' own count, the same for both sides for good. It travels
       * inside its notification, is kept by both sides from then on, and `open` gives it whole, in view or not.
       * `message`: the chat message it is, where it is one, met by the other side as itself too.
       */
      part?: Readonly<{
        kind: string;
        attrs: readonly (readonly [string, string])[];
        note: string;
        message?: Message;
      }>;
    }
  /** A thumbs up on one message, `to` its own id; with the speaker's suggestion of what to recall where a `forward`
   * ended on it, shown with it (it has nothing to open). */
  | { kind: "acknowledged"; to: string; toCid?: string; recall?: string }
  /** The thinker came to rest, with what its last reply said, if anything. */
  | { kind: "rested"; text: string };

export type Message = Readonly<Head & Body>;

/** A message with every part but its `cid`. */
export type Unnumbered = Message extends infer One ? (One extends Message ? Omit<One, "cid"> : never) : never;

/**
 * Whose numbers are whose in a chat that harnesses share, so that a message has one number for all of them and no two
 * messages have the same: past all that any of them had used (`from`), each takes every `step`th, begun at its `place`.
 */
export type Numbers = Readonly<{ from: number; step: number; place: number }>;

/** The next number after `highest`, the highest there is; `share`: its own share of them (null: every one is). */
export function nextNumber(highest: number, share: Numbers | null): number {
  if (share === null) {
    return highest + 1;
  }
  const first = share.from + share.place;
  return highest < first ? first : first + (Math.floor((highest - first) / share.step) + 1) * share.step;
}

/** A message's number: "C7" is 7. */
export const numberOf = (message: Message): number => Number(message.cid.slice(1));

/**
 * Whether a message is the run's own and not a person's: the speaker's, or, in a chat with no speaker, the thinker's,
 * which it says in the chat itself. Told by the sender's name.
 */
export const runsOwn = (message: Pick<Message, "from">): boolean =>
  message.from === "speaker" || message.from === "thinker";

/** The number of the message it replies to, as word of it says so; none, left out. */
export const replyingTo = (message: Message): { to?: number } =>
  message.kind === "message" && message.toCid !== undefined ? { to: Number(message.toCid.slice(1)) } : {};

/** A message's text, if it has one: an acknowledgement has none. */
export const textOf = (message: Message): string => (message.kind === "acknowledged" ? "" : message.text);
