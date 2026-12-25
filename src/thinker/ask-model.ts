/**
 * Asking the thinker's model: its context, held as data, turned into the messages its provider takes
 * (`shared/context`: `prepare`, then `toMessages`), sent with its instructions and tools, and its reply turned back
 * into blocks of the context. This is the thinker's `askModel` (`thinker.ts`).
 */

import { prepare } from "../shared/context/prepare.ts";
import { toMessages } from "../shared/context/to-messages.ts";
import type { Block, Config, Context, Message } from "../shared/context/types.ts";
import type { Asking } from "../shared/look.ts";
import type { Reply } from "../shared/model.ts";
import type { Instructions, ModelMessage, Request } from "../shared/request.ts";

// how the thinker's context is drawn: memories and entries by `id`, a stretch's entries run together, an entry's time
// said only where it differs from the one before
export const DRAWN_AS: Config = { idName: "id", apart: false, everyLearnedAt: false, callHandles: false };

/**
 * The thinker's `askModel`. `instructions`: its instructions and tools as they are now, read each time it is asked.
 * `onReply`: told of each reply as the model gave it, for the run's record.
 */
export function askModelWith(o: {
  model: Asking;
  instructions: () => Instructions;
  onReply?: (reply: Reply) => void;
}): (context: Context, stop: AbortSignal) => Promise<Block[]> {
  return async (context, stop) => {
    const reply = await o.model(requestOf(context, o.instructions()), stop);
    o.onReply?.(reply);
    // a reply cut at its length limit is never run, nothing of it kept: the run stops there, and carried on the same
    // request is made again
    if (reply.stopped === "length") {
      throw new Error(
        "the thinker's reply was cut at its length limit, so nothing of it was run (carry on to ask again)",
      );
    }
    return blocksOf(reply);
  };
}

/**
 * The thinker's request, made from its context alone: the same context always gives the same request, so between
 * cuts, where the context only grows, each request is the last with more on its end, and the model's cache holds.
 * `note`: what it is asked on top of that, for a pause or a clean-up, with the rounds of that asking so far; none of
 * it is kept in its context.
 */
export function requestOf(
  context: Context,
  instructions: Instructions,
  note?: Readonly<{ text: string; rounds: readonly ModelMessage[] }>,
): Request {
  // (a memory view with nothing to draw, a small look that brought nothing, is no message at all: nothing is sent
  // for it)
  const messages = toMessages(instructions.text, context, prepare(context), DRAWN_AS)
    .filter((message) => message.role !== "system" || message.content !== "")
    .map(forDriver);
  const asked = note === undefined ? [] : [{ role: "user", kind: "note", content: note.text } as const, ...note.rounds];
  return { messages: [...messages, ...asked], tools: instructions.tools };
}

/** A message as the drawer gives it, as the driver takes it. The first system message is the instructions; any later
 * one is memory brought in, or word of messages. */
function forDriver(message: Message, at: number): ModelMessage {
  if (message.role !== "system") {
    return message;
  }
  const kind = at === 0 ? "instructions" : message.content.startsWith("<notifications") ? "notice" : "memory";
  return { role: "system", kind, content: message.content };
}

/** A reply as blocks of the context: its reasoning, its words, then its calls. One that says nothing at all is still a
 * reply: a block of no words, so the thinker has said its piece and does not ask again. */
export function blocksOf(reply: Reply): Block[] {
  const blocks: Block[] = [
    ...(reply.reasoning === "" ? [] : [{ kind: "reasoning", text: reply.reasoning } as const]),
    ...(reply.text === "" ? [] : [{ kind: "text", text: reply.text } as const]),
    ...reply.calls.map((call) => ({ kind: "call", ...call }) as const),
  ];
  return blocks.length > 0 ? blocks : [{ kind: "text", text: "" }];
}
