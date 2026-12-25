/**
 * `discuss`, `acknowledge` and `share`: how the thinker reaches the other side, which is the speaker, or the chat
 * itself in a chat with no speaker.
 *
 *   discuss      says something, pointing at the message `to` names if it names one; set to acknowledge, a thumbs up
 *                on that message as well as the text or instead of it
 *   acknowledge  a thumbs up alone: a `discuss` with no text, set to acknowledge
 *   share        passes things it holds (a source, a message) to the other side exactly as it has them, each with a
 *                note, as one notification
 *
 * A message it names must be one it has opened. Each tool reads the context and says what happened; none changes it.
 */

import { xmlOf } from "../lib/xml.ts";
import { renderOpened } from "../shared/context/render.ts";
import type { Config, Context, Notification, OpenedMessage, Source } from "../shared/context/types.ts";
import { prompt as sharedPrompt } from "../shared/tools/prompts.ts";
import { prompt } from "./prompts.ts";

/** One thing shared: what it is, as the thinker has it, and its note on it. */
export type Shared = Pick<Source, "attrs" | "at" | "text"> & { is: "file" | "result" | "message"; note: string };

/** The other side, as the thinker's tools reach it. */
export type OtherSide = Readonly<{
  /** sends these words, pointing at the message with this number where there is one -> the number of the message
   * sent */
  say(text: string, to: number | null): number;
  /** a thumbs up on a message, and whether it has given that message one already */
  acknowledge(to: number): void;
  acknowledged(to: number): boolean;
  /** sends these things as one notification -> the id each is known by from then on, by both sides */
  share(things: readonly Shared[]): string[];
  /** the messages with these numbers, whole, in that order; one it has never had is left out */
  wholeMessages(ids: readonly number[]): Promise<OpenedMessage[]>;
}>;

/** What a `discuss` asks for; an `acknowledge` is one with no text, acknowledging. */
export type Discussion = Readonly<{
  tool: "discuss" | "acknowledge";
  text: string;
  to: string | null;
  acknowledging: boolean;
}>;

/** What a `discuss` or an `acknowledge` comes to: the tool's answer, and the number of the message it sent (null: it
 * sent none). */
export async function discuss(
  context: Context,
  { tool, text, to, acknowledging }: Discussion,
  other: OtherSide,
  now: Temporal.Instant,
  config: Config,
): Promise<{ answer: string; sent: number | null }> {
  const unsent = (answer: string) => ({ answer, sent: null });
  // any text is something to say, white space alone included
  const saying = text !== "";
  if (!saying && !acknowledging) {
    return unsent(sharedPrompt("discuss_nothing-to-send"));
  }
  if (acknowledging && to === null) {
    return unsent(sharedPrompt("discuss_not-acknowledged"));
  }

  // the message it points at: one it has word of and has opened, or one from before, no longer in its context, which
  // it is then given whole again after the answer
  const inView = messagesInView(context);
  const pointed = to === null ? null : (inView.find((one) => `C${one.id}` === to) ?? null);
  if (pointed !== null && !pointed.opened) {
    return unsent(prompt("discuss_unread", { ids: `C${pointed.id}`, tool }));
  }
  const fromBefore = to === null || pointed !== null ? [] : await other.wholeMessages(numbersOf([to]));
  const at = pointed?.id ?? fromBefore[0]?.id ?? null;
  if (to !== null && at === null) {
    return unsent(sharedPrompt("discuss_no-message", { ids: said(inView.map((one) => `C${one.id}`)) }));
  }

  const already = acknowledging && at !== null && other.acknowledged(at);
  if (!saying && already) {
    return unsent(sharedPrompt("discuss_already-acknowledged"));
  }
  const sent = saying ? other.say(text, at) : null;
  if (acknowledging && at !== null && !already) {
    other.acknowledge(at);
  }
  // (a message sent is shown as it was sent, which says it was: no words for that)
  const words = !saying
    ? [sharedPrompt("discuss_sent")]
    : already
      ? [sharedPrompt("discuss_sent-already-acknowledged")]
      : [];
  return { answer: [...words, ...fromBefore.map((one) => xmlOf(renderOpened(one, now, config)))].join("\n"), sent };
}

/** What a `share` comes to: the tool's answer. Any id that names nothing it holds, a thing with no note, or a message
 * not opened, and nothing is sent. */
export async function share(
  context: Context,
  named: readonly Readonly<{ id: string; note: string }>[],
  other: OtherSide,
): Promise<string> {
  if (named.length === 0) {
    return sharedPrompt("share_nothing-to-share");
  }
  const sources = new Map(sourcesHeld(context).map((one) => [`S${one.id}`, one]));
  const messages = new Map(messagesInView(context).map((one) => [`C${one.id}`, one]));
  const wrong = named.filter((one) => !sources.has(one.id) && !messages.has(one.id));
  if (wrong.length > 0) {
    return sharedPrompt("share_no-item", { ids: wrong.map((one) => one.id).join(", ") });
  }
  const bare = named.filter((one) => one.note === "");
  if (bare.length > 0) {
    return sharedPrompt("share_no-note", { ids: bare.map((one) => one.id).join(", ") });
  }
  const unopened = named.find((one) => messages.get(one.id)?.opened === false);
  if (unopened !== undefined) {
    return prompt("discuss_unread", { ids: unopened.id, tool: "share" });
  }

  const whole = await other.wholeMessages(numbersOf(named.map((one) => one.id).filter((id) => messages.has(id))));
  const things = named.flatMap(({ id, note }): Shared[] => {
    const source = sources.get(id);
    if (source !== undefined && source.is !== null) {
      return [{ is: source.is, attrs: source.attrs, at: source.at, text: source.text, note }];
    }
    const message = whole.find((one) => `C${one.id}` === id);
    return message === undefined
      ? []
      : [{ is: "message", attrs: { in: message.in, from: message.from }, at: message.sent, text: message.text, note }];
  });
  return sharedPrompt("share_shared", { ids: other.share(things).join(", ") });
}

/** The messages the thinker has had word of that are still in its context, in the order they came, each once (one it
 * had not opened may be listed again). */
export function messagesInView(context: Context): Notification[] {
  const all = context.blocks.flatMap((block) => (block.kind === "notifications" ? block.of : []));
  return [...new Map(all.map((one) => [one.id, one])).values()];
}

/** The messages in `chat` the thinker has had word of and not opened. */
export function unopenedIn(context: Context, chat: Notification["in"]): Notification[] {
  return messagesInView(context).filter((one) => one.in === chat && !one.opened);
}

/** The sources the thinker holds: those kept at the front, then each a result brought (one read again, as it was
 * read last). */
function sourcesHeld(context: Context): Source[] {
  return [
    ...context.sources,
    ...context.blocks.flatMap((block) => (block.kind === "result" && block.is !== null ? [block] : [])),
  ];
}

/** The numbers of messages named by id ("C7" is 7); a name that is no message's id names none. */
function numbersOf(ids: readonly string[]): number[] {
  return ids.flatMap((id) => (/^C\d+$/.test(id) ? [Number(id.slice(1))] : []));
}

/** A list of ids as an answer says it. */
const said = (ids: readonly string[]): string => (ids.length === 0 ? "none" : ids.join(", "));
