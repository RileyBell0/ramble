/**
 * What the thinker is asked at a checkpoint, on its own request: its request as it stands, then a note in the user
 * role. Neither the note nor what it answers is kept in its context.
 *
 *   the pause      what is it doing? Its answer is what the curator is asked with.
 *   the clean-up   it may dismiss what it is done with, before its view is remade; asked again until it stops.
 */

import type { Context } from "../shared/context/types.ts";
import type { Asking } from "../shared/look.ts";
import type { Reply } from "../shared/model.ts";
import type { Instructions, ModelMessage } from "../shared/request.ts";
import { prompt as sharedPrompt } from "../shared/tools/prompts.ts";
import { requestOf } from "./ask-model.ts";
import { dismiss } from "./dismiss.ts";
import { prompt } from "./prompts.ts";
import { withDismissed } from "./thinker.ts";

type Asks = Readonly<{ pause: Asking; cleanUp: Asking; instructions: () => Instructions }>;

/** The pause: what the thinker says it is doing. Where its answer has no text but its reasoning has words, the
 * reasoning is taken (a blank line would ask the curator with nothing). */
export function askWhatItIsDoingWith({ pause, instructions }: Asks) {
  return async (context: Context, stop: AbortSignal): Promise<string> => {
    const reply = await pause(requestOf(context, instructions(), { text: prompt("stream-pause"), rounds: [] }), stop);
    const said = reply.text.trim();
    return said !== "" ? said : reply.reasoning.trim();
  };
}

/**
 * The clean-up: the thinker may only dismiss. Each dismiss is run and answered as ever; any other call is not run and
 * is answered so; it is asked again with its reply and the answers after it. A reply with no call ends it, and so does
 * one with a `wait` among its calls. Not asked at all where it holds nothing a dismiss could name. Hands back the
 * context with what it dismissed marked, and nothing else changed.
 */
export function letItCleanUpWith({ cleanUp, instructions }: Asks) {
  return async (context: Context, stop: AbortSignal): Promise<Context> => {
    if (!holdsASource(context)) {
      return context;
    }
    let after = context;
    const rounds: ModelMessage[] = [];
    while (true) {
      const note = { text: prompt("stream-cleanup"), rounds };
      const reply = await cleanUp(requestOf(context, instructions(), note), stop);
      rounds.push(...replyMessages(reply));
      for (const call of reply.calls) {
        let answer = sharedPrompt("cleanup_not-run", { tool: call.name });
        if (call.name === "dismiss") {
          const did = dismiss(after, String(call.args["source"] ?? "").trim());
          answer = did.answer;
          after = withDismissed(after, did.dismissed);
        }
        rounds.push({ role: "tool", callId: call.id, content: answer });
      }
      if (reply.calls.length === 0 || reply.calls.some((call) => call.name === "wait")) {
        return after;
      }
    }
  };
}

/** Whether the thinker holds anything a `dismiss` could name: a source at the front, or one a result brought. */
function holdsASource(context: Context): boolean {
  return context.sources.length > 0 || context.blocks.some((block) => block.kind === "result" && block.is !== null);
}

/** A reply as it goes back in the rounds: with its calls, its reasoning where it has any; one that made none, its
 * text alone (none at all where it said nothing). */
function replyMessages(reply: Reply): ModelMessage[] {
  const made = reply.calls.length > 0;
  if (!made && reply.text === "") {
    return [];
  }
  const reasoning = made && reply.reasoning.trim() !== "" ? reply.reasoning : null;
  return [{ role: "assistant", content: reply.text, reasoning, calls: reply.calls }];
}
