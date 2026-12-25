/**
 * The speaker's context and the one function that draws it. The speaker is its own small case: it has
 * no memory, its reasoning is not ours to read, and its replies go back in its provider's own form. So it does not
 * use the thinker's context or its drawer's rules for memory: it holds replies, results and what arrived, and this
 * file turns them into a request. A message, a thumbs up and a held source are drawn as the thinker's are.
 *
 * What the speaker is sent, in order: its instructions; then each block. A reply goes as its model gave it. A result
 * answers its call. What arrived answers the `wait` it came to where it was waiting, and is a message of its own
 * otherwise; things that arrive one after another are said together. The first thing sent after the instructions also
 * carries what is kept from turns let go for size: the sources and messages held, then the summary of those turns.
 */

import { xmlEl, xmlOf } from "../lib/xml.ts";
import { renderNotifications, renderResult, renderSource } from "../shared/context/render.ts";
import type { Block, Config, Notification, Source } from "../shared/context/types.ts";
import type { Reply } from "../shared/model.ts";
import type { Instructions, ModelMessage } from "../shared/request.ts";
import { prompt } from "./prompts.ts";

export type SpeakerContext = {
  // kept from turns let go for size, each until it is dismissed: files and results, and messages
  sources: Source[];
  messages: Notification[];
  summary: string | null; // of the turns let go; null where none has been
  blocks: SpeakerBlock[];
  // by number ("C7" is 7): every message it has had word of or sent; the chat's it has passed on to the thinker;
  // those it has given a thumbs up; those it has dismissed, which are not kept when their turn is let go
  had: number[];
  forwarded: number[];
  acknowledged: number[];
  dismissed: number[];
  // the instructions and tools the last request was sent with, as a digest (null: none sent yet): where they have
  // changed since, every reply made so far goes back bare
  sentWith: string | null;
  // the summary still owed for turns let go (null: none): the summary before them, and the turns in the parts it is
  // made in, oldest first. Made before the next request, a part at a time
  owed: { before: string | null; parts: SpeakerBlock[][] } | null;
  // how big its request was left when room was last made, in tokens (not said: none has been)
  roomMadeAt?: number;
};

export type SpeakerBlock =
  // a reply as its model gave it. `bare`: sent back without its reasoning, because something before it has changed
  // since it was made (its provider refuses reasoning that follows a changed start)
  | { kind: "reply"; reply: Reply; bare: boolean }
  | Extract<Block, { kind: "result" }>
  // what arrived: messages (each whole) and thumbs up
  | { kind: "arrived"; of: Notification[] }
  // things the thinker shared, each whole, with its note on why
  | { kind: "shared"; things: { id: string; is: string; attrs: Record<string, string>; note: string; text: string }[] }
  // the thinker came to rest, with what its last reply said
  | { kind: "stopped"; text: string }
  // a `wait` ran out with nothing arrived, after this many seconds
  | { kind: "timed out"; seconds: number };

// how the speaker is shown ids: as the thinker is
const DRAWN_AS: Config = { idName: "id", apart: false, everyLearnedAt: false, callHandles: false };

export function toSpeakerMessages(
  instructions: Instructions,
  context: SpeakerContext,
  // something of ours said after everything it holds (the clean-up's notice), and what was asked and answered since
  notice?: string,
  since: readonly ModelMessage[] = [],
): ModelMessage[] {
  const messages: ModelMessage[] = [{ role: "system", kind: "instructions", content: instructions.text }];
  // what is ours to say next: the answer to a `wait` still waiting, else a message of its own
  const waiting = new Set<string>();
  // (things of ours that come one after another, nothing of the speaker's between, are said together: `said` is
  // where the last of them stands, null once the speaker has replied or a call has been answered since)
  let said: number | null = null;
  const say = (content: string): void => {
    const before = said === null ? undefined : messages[said];
    if (said !== null && before !== undefined && before.role !== "assistant") {
      messages[said] = { ...before, content: `${before.content}\n\n${content}` };
      return;
    }
    const [answering] = waiting;
    if (answering !== undefined) {
      waiting.delete(answering);
      messages.push({ role: "tool", callId: answering, content });
    } else {
      messages.push({ role: "user", kind: "turn", content });
    }
    said = messages.length - 1;
  };

  let kept: string[] = keptFromBefore(context);
  for (const block of context.blocks) {
    if (block.kind === "reply") {
      messages.push(...replyMessages(block.reply, block.bare));
      said = null;
      for (const call of block.reply.calls.filter((one) => one.name === "wait")) {
        waiting.add(call.id);
      }
    } else if (block.kind === "result") {
      // (a `wait`'s own result holds nothing: what arrives next is its answer)
      if (!waiting.has(block.callId)) {
        messages.push({ role: "tool", callId: block.callId, content: resultText(block) });
        said = null;
      }
    } else {
      say([...kept, arrivedText(block)].join("\n\n"));
      kept = [];
    }
  }
  if (notice !== undefined) {
    say([...kept, notice].join("\n\n"));
    messages.push(...since);
  }
  return messages;
}

// a result as the tool gave it (the speaker's bring no memories and have none beside them)
function resultText(result: Extract<Block, { kind: "result" }>): string {
  return renderResult({ ...result, recalled: null, parts: null, beside: null }, DRAWN_AS);
}

// what is kept from turns let go, drawn once at the front: the sources and messages held, then the summary
function keptFromBefore(context: SpeakerContext): string[] {
  const held = [
    ...context.sources.map((source) => renderSource({ ...source, beside: null }, DRAWN_AS)),
    ...(context.messages.length === 0 ? [] : [xmlOf(renderNotifications(context.messages, DRAWN_AS).children)]),
  ];
  const summary =
    context.summary === null
      ? []
      : [xmlOf(xmlEl("summary", [["of", "your turns just before these, let go for size"]], `\n${context.summary}\n`))];
  return [...(held.length === 0 ? [] : [`<sources>\n${held.join("\n")}\n</sources>`]), ...summary];
}

function arrivedText(block: Exclude<SpeakerBlock, { kind: "reply" | "result" }>): string {
  if (block.kind === "arrived") {
    return xmlOf(renderNotifications(block.of, DRAWN_AS));
  }
  if (block.kind === "shared") {
    return xmlOf(
      block.things.map((one) =>
        xmlEl(
          "shared",
          [["id", one.id], ["kind", one.is], ...Object.entries(one.attrs), ["note", one.note]],
          `\n${one.text}\n`,
        ),
      ),
    );
  }
  if (block.kind === "stopped") {
    return block.text === "" ? "<stopped/>" : xmlOf(xmlEl("stopped", [], `\n${block.text}\n`));
  }
  return prompt("wait_timed-out", { seconds: String(block.seconds) });
}

// a reply as its model takes it back: in its provider's own form with its reasoning, unless sent bare
export function replyMessages(reply: Reply, bare: boolean): ModelMessage[] {
  if (reply.calls.length === 0 && reply.text === "" && (bare || reply.reasoning.trim() === "")) {
    return [];
  }
  const reasoning = !bare && reply.reasoning.trim() !== "" ? reply.reasoning : null;
  const native = !bare && reply.native !== undefined ? { native: reply.native } : {};
  return [{ role: "assistant", content: reply.text, reasoning, calls: reply.calls, ...native }];
}
