/**
 * Running one of the speaker's calls, on its own context (`context.ts`): the call is checked, run, and
 * its result put after it. Only `reply` and a thumbs up on a chat message reach the chat; `forward`, `discuss` and a
 * thumbs up on a message of the thinker's reach the thinker; every other call runs in its container.
 *
 * A message it may name (`to`, `id`) is any it has had word of or sent, in view or not. What it sends is held as the
 * result of the call that sent it, drawn under the id it was sent as, as the thinker's is.
 */

import { xmlEl, xmlOf } from "../lib/xml.ts";
import { renderOpened } from "../shared/context/render.ts";
import type { Block, Config, Source } from "../shared/context/types.ts";
import { type Body, type Message, numberOf } from "../shared/messages.ts";
import type { ToolCall } from "../shared/model.ts";
import { messageDrawn, openedOf } from "../shared/opened.ts";
import type { ToolSpec } from "../shared/request.ts";
import type { Tools } from "../shared/tool-run.ts";
import { checkedCall } from "../shared/tools/checked.ts";
import type { WriteNote } from "../shared/tools/note.ts";
import { prompt as sharedPrompt } from "../shared/tools/prompts.ts";
import { resultSource } from "../shared/tools/results.ts";
import { note } from "../thinker/note.ts";
import type { SpeakerContext } from "./context.ts";
import { prompt } from "./prompts.ts";

type Result = Extract<Block, { kind: "result" }>;

/** The chat with the person: what the speaker may do there. Each gives back the message as the chat has it. */
export type Chat = Readonly<{
  reply(text: string, to?: Readonly<{ id: string; cid: string }>): Message;
  acknowledge(to: Readonly<{ id: string; cid: string }>): Message;
}>;

export type SpeakerToolHandles = Readonly<{
  /** the tools it was offered, as they are now, and a call to each as its model writes one */
  tools(): readonly ToolSpec[];
  examples(): Readonly<Record<string, string>>;
  inContainer: Tools;
  writeNote: WriteNote;
  notesAt: string;
  /** a message of the run by its number ("C7" is 7); undefined: there is none */
  messageOf(number: number): Message | undefined;
  /** says something to the thinker, or gives a message of its a thumbs up -> the message sent */
  toThinker(body: Body): Message;
  /** passes a message of the chat on to the thinker */
  forward(message: Message): void;
  chat: Chat;
  now(): Temporal.Instant;
}>;

const DRAWN_AS: Config = { idName: "id", apart: false, everyLearnedAt: false, callHandles: false };

/** The context with the call run and its result after it. */
export async function runCall(
  context: SpeakerContext,
  asked: ToolCall,
  handles: SpeakerToolHandles,
  stop: AbortSignal,
): Promise<SpeakerContext> {
  const checked = checkedCall(asked, handles.tools(), handles.examples());
  if ("answer" in checked) {
    return withSaid(context, asked, checked.answer, handles);
  }
  const call = checked.call;
  switch (call.name) {
    case "wait":
      return withSaid(context, call, "", handles);
    case "reply":
      return reply(context, call, handles);
    case "forward":
      return forward(context, call, handles);
    case "discuss":
      return discuss(context, call, handles);
    case "acknowledge":
      return acknowledge(context, call, textArg(call, "to") ?? "", handles);
    case "dismiss":
      return dismiss(context, call, handles);
    case "open":
      return open(context, call, handles);
    case "note": {
      const wrote = await note(call.args, handles.writeNote, handles.notesAt, stop);
      return "answer" in wrote
        ? withSaid(context, call, wrote.answer, handles)
        : withHeld(context, call, { is: "file", attrs: { path: wrote.path } }, wrote.text, handles);
    }
    default: {
      const got = await handles.inContainer(call, stop);
      if (got.refused) {
        return withSaid(context, call, got.text, handles);
      }
      const met = got.brought?.source ?? resultSource(call);
      return withHeld(
        context,
        call,
        met.kind === "file"
          ? { is: "file", attrs: { path: met.path } }
          : { is: "result", attrs: { tool: met.tool, arguments: JSON.stringify(met.arguments) } },
        got.text,
        handles,
      );
    }
  }
}

/** Send a text to the chat; with `to`, as a reply to that chat message. */
function reply(context: SpeakerContext, call: ToolCall, handles: SpeakerToolHandles): SpeakerContext {
  const text = textArg(call, "text") ?? "";
  // (any text may be sent, a single space included)
  if (text === "") {
    return withSaid(context, call, prompt("reply_no-text"), handles);
  }
  const to = textArg(call, "to");
  const pointed = to === undefined ? undefined : named(context, to, handles, "chat");
  if (to !== undefined && pointed === undefined) {
    return withSaid(context, call, prompt("reply_no-item", { ids: idsOf(context, handles, "chat") }), handles);
  }
  const sent = handles.chat.reply(text, pointed && { id: pointed.id, cid: pointed.cid });
  return withSent(context, call, sent, handles);
}

/** Say something to the thinker, pointing at a message where `to` names one; set to acknowledge, a thumbs up on that
 * message as well as the text or instead of it. `recall`: what the thinker might call to mind, shown with the message. */
function discuss(context: SpeakerContext, call: ToolCall, handles: SpeakerToolHandles): SpeakerContext {
  const text = textArg(call, "text") ?? "";
  const to = textArg(call, "to");
  const acknowledging = call.args["acknowledge"] === true;
  if (text === "" && !acknowledging) {
    return withSaid(context, call, sharedPrompt("discuss_nothing-to-send"), handles);
  }
  if (acknowledging && to === undefined) {
    return withSaid(context, call, sharedPrompt("discuss_not-acknowledged"), handles);
  }
  const pointed = to === undefined ? undefined : named(context, to, handles);
  if (to !== undefined && pointed === undefined) {
    return withSaid(context, call, sharedPrompt("discuss_no-message", { ids: idsOf(context, handles) }), handles);
  }
  // (its thumbs up here always goes to the thinker, never the chat)
  const already = pointed !== undefined && context.acknowledged.includes(numberOf(pointed));
  if (text === "" && already) {
    return withSaid(context, call, sharedPrompt("discuss_already-acknowledged"), handles);
  }
  let after = context;
  if (acknowledging && pointed !== undefined && !already) {
    handles.toThinker({ kind: "acknowledged", to: pointed.id, toCid: pointed.cid });
    after = { ...after, acknowledged: [...after.acknowledged, numberOf(pointed)] };
  }
  if (text === "") {
    return withSaid(after, call, sharedPrompt("discuss_sent"), handles);
  }
  const recall = textArg(call, "recall");
  const sent = handles.toThinker({
    kind: "message",
    text,
    ...(pointed === undefined ? {} : { to: pointed.id, toCid: pointed.cid }),
    ...(recall === undefined || recall === "" ? {} : { recall }),
  });
  const also = acknowledging && already ? [sharedPrompt("discuss_sent-already-acknowledged")] : [];
  return withSent(after, call, sent, handles, also);
}

/** A thumbs up on a message, where the message is: in the chat, or to the thinker. A second on the same message
 * sends nothing and says so. */
function acknowledge(context: SpeakerContext, call: ToolCall, to: string, handles: SpeakerToolHandles): SpeakerContext {
  const pointed = named(context, to, handles);
  if (pointed === undefined) {
    return withSaid(context, call, sharedPrompt("discuss_no-message", { ids: idsOf(context, handles) }), handles);
  }
  if (context.acknowledged.includes(numberOf(pointed))) {
    return withSaid(context, call, sharedPrompt("discuss_already-acknowledged"), handles);
  }
  const at = { id: pointed.id, cid: pointed.cid };
  const made =
    pointed.in === "chat"
      ? handles.chat.acknowledge(at)
      : handles.toThinker({ kind: "acknowledged", to: at.id, toCid: at.cid });
  const after = {
    ...context,
    acknowledged: [...context.acknowledged, numberOf(pointed)],
    had: [...context.had, numberOf(made)],
  };
  return withSaid(after, call, sharedPrompt("discuss_sent"), handles);
}

/**
 * Pass the chat on to the thinker: every chat message it has had or sent and not yet passed on, up to the one named,
 * or all, each as itself. Its words for what may be worth calling to mind ride on the last one.
 */
function forward(context: SpeakerContext, call: ToolCall, handles: SpeakerToolHandles): SpeakerContext {
  const upTo = textArg(call, "id");
  if (upTo !== undefined && named(context, upTo, handles, "chat") === undefined) {
    return withSaid(context, call, prompt("forward_no-item", { ids: idsOf(context, handles, "chat") }), handles);
  }
  const waiting = hadIn(context, handles, "chat").filter((one) => !context.forwarded.includes(numberOf(one)));
  const end = upTo === undefined ? waiting.length : waiting.findIndex((one) => one.cid === upTo) + 1;
  const items = waiting.slice(0, end);
  if (items.length === 0) {
    return withSaid(context, call, prompt("forward_nothing-to-forward"), handles);
  }
  const recall = textArg(call, "recall");
  items.forEach((one, at) => {
    const carries = at === items.length - 1 && one.kind === "message" && recall !== undefined && recall !== "";
    handles.forward(carries ? { ...one, recall } : one);
  });
  return withSaid(
    { ...context, forwarded: [...context.forwarded, ...items.map(numberOf)] },
    call,
    prompt("forward_forwarded", { ids: items.map((one) => one.cid).join(", ") }),
    handles,
  );
}

/** Give things whole again, by id: a thing the thinker shared ("X3"), or a message it has had or sent ("C7"). Every
 * id must name one; what it gives is held as the call's result. */
function open(context: SpeakerContext, call: ToolCall, handles: SpeakerToolHandles): SpeakerContext {
  const ids = Array.isArray(call.args["ids"]) ? call.args["ids"].map(String) : [];
  const shared = context.blocks.flatMap((block) => (block.kind === "shared" ? block.things : []));
  const given = ids.map((id) => {
    const thing = shared.find((one) => one.id === id);
    if (thing !== undefined) {
      const attrs = [
        ["id", thing.id],
        ["kind", thing.is],
        ...Object.entries(thing.attrs),
        ["note", thing.note],
      ] as const;
      return xmlOf(xmlEl("shared", attrs, `\n${thing.text}\n`));
    }
    const message = named(context, id, handles);
    return message && xmlOf(renderOpened(openedOf(message), handles.now(), DRAWN_AS));
  });
  if (ids.length === 0 || given.includes(undefined)) {
    const all = [...shared.map((one) => one.id), ...hadIn(context, handles).map((one) => one.cid)];
    return withSaid(
      context,
      call,
      prompt("open_no-share", { ids: all.length === 0 ? "none" : all.join(", ") }),
      handles,
    );
  }
  const what = { is: "result" as const, attrs: { tool: call.name, arguments: ids.join(", ") } };
  return withHeld(context, call, what, given.join("\n"), handles);
}

/** Mark something it holds as done with: a source by its number ("S5"), or a message by its id ("C7"). It stays
 * where it is until room is next made, and is not kept then (so what was sent before stays as it was sent). */
function dismiss(context: SpeakerContext, call: ToolCall, handles: SpeakerToolHandles): SpeakerContext {
  const name = (textArg(call, "source") ?? "").trim();
  const message = named(context, name, handles);
  if (message !== undefined && !context.dismissed.includes(numberOf(message))) {
    const after = { ...context, dismissed: [...context.dismissed, numberOf(message)] };
    return withSaid(after, call, sharedPrompt("dismiss_dismissed", { id: name }), handles);
  }
  const held = sourcesHeld(context).filter((one) => !one.dismissed);
  if (!held.some((one) => `S${one.id}` === name)) {
    const kept = context.messages.filter((one) => !context.dismissed.includes(one.id));
    const ids = [...held.map((one) => `S${one.id}`), ...kept.map((one) => `C${one.id}`)];
    const answer = sharedPrompt("dismiss_no-source", { ids: ids.length === 0 ? "none" : ids.join(", ") });
    return withSaid(context, call, answer, handles);
  }
  const marked = <S extends Source>(one: S): S => (`S${one.id}` === name ? { ...one, dismissed: true } : one);
  const after = {
    ...context,
    sources: context.sources.map(marked),
    blocks: context.blocks.map((block) => (block.kind === "result" ? marked(block) : block)),
  };
  return withSaid(after, call, sharedPrompt("dismiss_dismissed", { id: name }), handles);
}

// -- what the tools share -----------------------------------------------------------------------------------------------

const textArg = (call: ToolCall, name: string): string | undefined => {
  const value = call.args[name];
  return typeof value === "string" ? value : undefined;
};

/** The messages it has had word of or sent, in order; of one chat alone where `into` says. */
function hadIn(context: SpeakerContext, handles: SpeakerToolHandles, into?: Message["in"]): Message[] {
  return context.had
    .toSorted((a, b) => a - b)
    .flatMap((number) => handles.messageOf(number) ?? [])
    .filter((one) => into === undefined || one.in === into);
}

/** The message an id names, where it is one the speaker has had or sent (in that chat, where `into` says). */
function named(
  context: SpeakerContext,
  id: string,
  handles: SpeakerToolHandles,
  into?: Message["in"],
): Message | undefined {
  return hadIn(context, handles, into).find((one) => one.cid === id);
}

/** The ids it may name, as an answer lists them. */
function idsOf(context: SpeakerContext, handles: SpeakerToolHandles, into?: Message["in"]): string {
  const ids = hadIn(context, handles, into).map((one) => one.cid);
  return ids.length === 0 ? "none" : ids.join(", ");
}

/** The sources it holds: those kept from before, then each a result brought. */
function sourcesHeld(context: SpeakerContext): Source[] {
  return [
    ...context.sources,
    ...context.blocks.flatMap((block) => (block.kind === "result" && block.is !== null ? [block] : [])),
  ];
}

/** The context with a result that is only what was said. */
function withSaid(context: SpeakerContext, call: ToolCall, text: string, handles: SpeakerToolHandles): SpeakerContext {
  const result: Result = {
    kind: "result",
    callId: call.id,
    recalled: null,
    parts: null,
    id: 0,
    is: null,
    attrs: {},
    at: handles.now(),
    text,
    beside: null,
    dismissed: false,
  };
  return { ...context, blocks: [...context.blocks, result] };
}

/** The context with a result that is a source it now holds, under the number it has (one read again) or the lowest
 * nothing it holds has. */
function withHeld(
  context: SpeakerContext,
  call: ToolCall,
  what: Pick<Source, "is" | "attrs">,
  text: string,
  handles: SpeakerToolHandles,
): SpeakerContext {
  const held = sourcesHeld(context);
  const same = held.find((one) => one.is === what.is && JSON.stringify(one.attrs) === JSON.stringify(what.attrs));
  let free = 1;
  while (held.some((one) => one.id === free)) {
    free += 1;
  }
  const result: Result = {
    kind: "result",
    callId: call.id,
    recalled: null,
    parts: null,
    ...what,
    id: same?.id ?? free,
    at: handles.now(),
    text,
    beside: null,
    dismissed: false,
  };
  return { ...context, blocks: [...context.blocks, result] };
}

/** The context with a message it sent held as the result of the call that sent it: the message as it was sent, under
 * the id both sides know it by, then any words more. */
function withSent(
  context: SpeakerContext,
  call: ToolCall,
  sent: Message,
  handles: SpeakerToolHandles,
  also: readonly string[] = [],
): SpeakerContext {
  const drawn = messageDrawn(sent, DRAWN_AS);
  const what = { is: "result" as const, attrs: { tool: call.name, sent: sent.cid } };
  const after = { ...context, had: [...context.had, numberOf(sent)] };
  return withHeld(after, call, what, [drawn, ...also].join("\n"), handles);
}
