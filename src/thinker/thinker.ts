/**
 * The thinker: a model with its tools.
 *
 *   while not stopped:
 *     the model made calls that have no results yet  -> run them, and put in their results
 *     their results are the last thing there         -> look for the reply's cues, and put in what that brings
 *     then                                           -> settle, then ask the model and put its reply in
 *
 * That is all of it. `settle` is its one door to the rest of the harness, gone through only when no call is waiting
 * for its result. Behind it the harness may wait as long as it must (a checkpoint, learning catching up, a message to
 * come when the thinker has said its piece), and it hands back the context as the thinker should now have it: as it
 * was, or redrawn after a cut, or with memory or word of a message added. The thinker does not know which, and does
 * not need to: it gets its context and carries on.
 *
 * What it does next is read from its context alone, so a run paused anywhere and carried on does what it would have
 * done. Nothing is changed until a step is whole: one stopped part-way is done again.
 */

import { logFor } from "../log/log.ts";
import type { Block, Context } from "../shared/context/types.ts";

const log = logFor("thinker");

type Call = Extract<Block, { kind: "call" }>;
type Result = Extract<Block, { kind: "result" }>;

/** What running a call came to: its result; and the sources in the context it dismissed and the messages it opened,
 * by number. */
export type Ran = Readonly<{
  result: Result;
  dismissed: readonly number[];
  opened: readonly number[];
}>;

/** What the thinker is given to work with. */
export type Handles = Readonly<{
  /** asks the model, with the context as it stands -> the blocks of its reply (reasoning, text, calls) */
  askModel(context: Context, stop: AbortSignal): Promise<Block[]>;
  /** runs one of the model's calls -> what it came to */
  runCall(call: Call, context: Context, stop: AbortSignal): Promise<Ran>;
  /** looks for the cues of the reply whose calls have all had their results -> what that brings, to stand after the
   * last of them (the memory the cues fetched; none: the reply had no cue, or there is nothing to show) */
  lookForCues(context: Context, stop: AbortSignal): Promise<Block[]>;
  /** the harness's moment, when no call is waiting for its result: resolves once the thinker should ask its model,
   * with the context it should ask it with */
  settle(context: Context, stop: AbortSignal): Promise<Context>;
  /** called with the context after every step: what a run is saved from, and what the rest of the harness follows */
  onStep(context: Context): void;
  stop: AbortSignal;
}>;

export async function thinker(
  from: Context,
  { askModel, runCall, lookForCues, settle, onStep, stop }: Handles,
): Promise<Context> {
  let context = from;
  while (!stop.aborted) {
    const calls = callsToRun(context);
    if (calls.length > 0) {
      // Each result goes in as it comes, and is held before anything more is done: a call is run once.
      for (const call of calls) {
        const before = context;
        const ran = await log.during(
          "running a call",
          { tool: call.name, arguments: call.args, call: call.id },
          () => runCall(call, before, stop),
          ({ result, dismissed, opened }) => ({
            result: { text: result.text, is: result.is, ...(result.is === null ? {} : { source: `S${result.id}` }) },
            dismissed,
            opened,
          }),
        );
        context = withResult(context, ran);
        onStep(context);
      }
      continue;
    }

    // What the reply's cues bring goes in after the last of its results, since nothing may stand between a reply's
    // calls and their results. The look is owed while those results are the last thing in the context, which is
    // read from the context alone: a run stopped during the look makes it on carrying on, and runs no call again.
    // (One that brought nothing leaves the results last, so a run stopped after it and before the model's next
    // reply makes that look once more.)
    if (context.blocks.at(-1)?.kind === "result") {
      const brought = await lookForCues(context, stop);
      if (brought.length > 0) {
        context = withBlocks(context, brought);
        onStep(context);
      }
    }

    context = await settle(context, stop);
    if (stop.aborted) {
      break;
    }
    const reply = await askModel(context, stop);
    context = withBlocks(context, reply);
    onStep(context);
  }
  return context;
}

/** The calls the model has made that still need running: those with no result yet, in the order it made them. */
export function callsToRun(context: Context): Call[] {
  const haveResults = new Set(context.blocks.flatMap((block) => (block.kind === "result" ? [block.callId] : [])));
  return context.blocks.flatMap((block) => (block.kind === "call" && !haveResults.has(block.id) ? [block] : []));
}

/** The context with these blocks added at its end. */
function withBlocks(context: Context, blocks: readonly Block[]): Context {
  return { ...context, blocks: [...context.blocks, ...blocks] };
}

/** The context with a call's result at its end, and what that call did to what was there already: the sources it
 * dismissed marked so, the messages it opened marked so. A result that is a source holds its number. */
export function withResult(context: Context, { result, dismissed, opened }: Omit<Ran, "brought">): Context {
  const marked = withDismissed(context, dismissed);
  const blocks = marked.blocks.map(
    (block): Block =>
      block.kind === "notifications" && block.of.some((one) => opened.includes(one.id))
        ? { ...block, of: block.of.map((one) => (opened.includes(one.id) ? { ...one, opened: true } : one)) }
        : block,
  );
  return {
    ...marked,
    ids: result.is === null ? marked.ids : { ...marked.ids, sources: new Set([...marked.ids.sources, result.id]) },
    blocks: [...blocks, result],
  };
}

/** The context with these sources marked dismissed, wherever they are held: at the front, or as the result that
 * brought them. */
export function withDismissed(context: Context, dismissed: readonly number[]): Context {
  if (dismissed.length === 0) {
    return context;
  }
  return {
    ...context,
    sources: context.sources.map((one) => (dismissed.includes(one.id) ? { ...one, dismissed: true } : one)),
    blocks: context.blocks.map((block) =>
      block.kind === "result" && block.is !== null && dismissed.includes(block.id)
        ? { ...block, dismissed: true }
        : block,
    ),
  };
}
