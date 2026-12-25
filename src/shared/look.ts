/**
 * One look by a small model: it is told what its job is, shown something, and given tools; its answers are the calls it
 * makes, never its text. Each reply's calls are checked and answered in order, and it is asked again with the answers,
 * until the look ends. Every step but the thinker and the speaker asks its model through here.
 *
 *   a call      one that cannot be read, or that names no tool of the look's, is answered so. One wrong in its structure
 *               (a field missing, of the wrong type, outside its list, or not the tool's) is answered with what is
 *               wrong. Any other is taken (`take`)
 *   the end     a reply with no call ends it, unless something is left to say: that it has made no call yet
 *               (`endsOnDone`), what it has not done (`unfinished`), or one message more (`afterClose`, `atEnd`). So
 *               does a round after which its job is done (`done`)
 *   a reply     cut for length: the look fails, ends with what it has, or goes on, as its step says (`whenCut`)
 *
 * There is no limit on its rounds but a backstop against one that loops. A refusal or a failure rejects, as the model does.
 */

import { callFaults, withoutNulls } from "../lib/call-shape.ts";
import { xmlUnescapeAll } from "../lib/xml.ts";
import type { Reply, ToolCall } from "./model.ts";
import type { ModelMessage, Request, ToolSpec } from "./request.ts";
import { checkedCall, faultSaid } from "./tools/checked.ts";
import { prompt } from "./tools/prompts.ts";

/** Where a look's requests go. */
export type Asking = (request: Request, stop: AbortSignal) => Promise<Reply>;

/** Rounds past which a look is taken to be looping: far more than a look needs. */
const RUNAWAY_ROUNDS = 500;

/** A reply of just `done` (quoted or not, a full stop after it, in any case). */
export const DONE = /^\s*[`"'*]*done[`"'*]*\.?\s*$/i;

/** A look that failed because its reply was cut for length. */
export class CutForLength extends Error {
  override name = "CutForLength";
}

type Look = Readonly<{
  instructions: string;
  tools: readonly ToolSpec[];
  /** what it is shown */
  view: string;
  /** takes a call -> its answer; nothing: "Noted." */
  take: (call: ToolCall) => string | undefined;
  /** a call wrong in its structure (`said`: what is wrong) -> its answer; not given: the same words for every look */
  faults?: (call: ToolCall, said: string) => string;
  /** the fields whose value may be outside its list */
  open?: readonly string[];
  /** its calls' texts are taken as written. (Otherwise the escapes of what it was shown, `&lt;` and the like, which a
   * model copies along with the words, are read back.) */
  asWritten?: boolean;
  /** the tool the next round must call, asked before each round; null: none */
  require?: () => string | null;
  /** it is to end by saying `done`: where it makes no call at all, it is told so once */
  endsOnDone?: boolean;
  /** after each round's calls: a note added to the last answer */
  roundEnd?: () => string | null;
  /** what is not done yet, said when it would end */
  unfinished?: () => string | null;
  /** (with `endsOnDone`) one message more as it ends, given what it said; the next reply with no call ends it */
  afterClose?: (said: string) => string | null;
  /** the last thing asked before it ends, each time it would; it may wait */
  atEnd?: (said: string) => Promise<string | null>;
  /** whether its job is done, asked after each round */
  done?: () => boolean;
  /** a reply cut for length fails the look, in this step's name (but not after `afterClose`, its work being done); or
   * ends it, with what it has taken. Not given: it goes on */
  whenCut?: Readonly<{ fails: string }> | "ends";
}>;

export async function look(model: Asking, its: Look, stop: AbortSignal): Promise<void> {
  const messages: ModelMessage[] = [
    { role: "system", kind: "instructions", content: its.instructions },
    { role: "user", kind: "view", content: its.view },
  ];
  let madeCall = false;
  let toldNoCall = false;
  let closed = false;

  /** what is said to a reply that made no call; null: the look ends */
  const more = async (said: string): Promise<string | null> => {
    let note: string | null = null;
    if (its.endsOnDone === true) {
      if (!closed && !madeCall && !toldNoCall && !DONE.test(said)) {
        toldNoCall = true;
        return prompt("look_no-call");
      }
      if (!closed) {
        note = its.afterClose?.(said) ?? null;
        closed = note !== null;
      }
    } else {
      note = its.unfinished?.() ?? null;
    }
    return note ?? (await its.atEnd?.(said)) ?? null;
  };

  /** a call's answer */
  const answered = (call: ToolCall, examples: Reply["examples"]): string => {
    const spec = its.tools.find((one) => one.name === call.name);
    if (spec === undefined || call.unreadable !== undefined) {
      const checked = checkedCall(call, its.tools, examples ?? {});
      return "answer" in checked ? checked.answer : "";
    }
    madeCall = true;
    const args = withoutNulls({ ...call.args });
    const faults = callFaults(spec.parameters, args, its.open ?? []);
    if (faults.length > 0) {
      const said = faults.map(faultSaid).join("; ");
      return its.faults?.(call, said) ?? prompt("call_faults", { faults: said });
    }
    return its.take({ ...call, args: its.asWritten === true ? args : xmlUnescapeAll(args) }) ?? "Noted.";
  };

  for (let round = 0; round < RUNAWAY_ROUNDS; round += 1) {
    const require = its.require?.() ?? null;
    const reply = await model(
      { messages: [...messages], tools: its.tools, ...(require === null ? {} : { require }) },
      stop,
    );
    const cut = reply.stopped === "length";
    if (cut && typeof its.whenCut === "object") {
      if (closed) {
        return;
      }
      throw new CutForLength(`${its.whenCut.fails} did not do its work: its look ended "cut for length"`);
    }
    messages.push({
      role: "assistant",
      content: reply.text,
      reasoning: reply.reasoning.trim() === "" ? null : reply.reasoning,
      calls: reply.calls,
      ...(reply.native === undefined ? {} : { native: reply.native }),
    });

    if (reply.calls.length === 0) {
      const note = await more(reply.text);
      if (note === null) {
        return;
      }
      messages.push({ role: "user", kind: "note", content: note });
      continue;
    }

    const answers = reply.calls.map((call) => ({ callId: call.id, content: answered(call, reply.examples) }));
    const note = its.roundEnd?.() ?? null;
    messages.push(
      ...answers.map(({ callId, content }, at) => ({
        role: "tool" as const,
        callId,
        content: note !== null && at === answers.length - 1 ? `${content} ${note}` : content,
      })),
    );
    if (its.done?.() === true || (cut && its.whenCut === "ends")) {
      return;
    }
  }
  throw new Error(`ran away: ${RUNAWAY_ROUNDS} rounds without ending (the backstop, never said to a model)`);
}
