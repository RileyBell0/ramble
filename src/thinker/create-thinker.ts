/**
 * The thinker as the run has it: its loop (`thinker.ts`) and what stands behind the loop's one door
 * (`room.ts`), each handed what it asks for. It keeps its own state: its thinking, and where making room stands.
 */

import type { Messages } from "../chat/messages.ts";
import type { Config } from "../config.ts";
import type { Container } from "../container/container.ts";
import type { Curator } from "../curator/curator.ts";
import { type Ended, endedOn } from "../lib/ended.ts";
import { logFor } from "../log/log.ts";
import { numbersIn, numbersLog } from "../log/numbers.ts";
import type { Models } from "../models.ts";
import type { Context } from "../shared/context/types.ts";
import type { Background } from "../work/work.ts";
import { askModelWith, DRAWN_AS } from "./ask-model.ts";
import { askWhatItIsDoingWith, letItCleanUpWith } from "./asks.ts";
import { askCutterWith, askWhatMayLeaveWith } from "./dividing.ts";
import { instructionsFor } from "./instructions.ts";
import { endOf, freshRoom, freshThinking, type Room, settleWith, type Thinking } from "./room.ts";
import { cuesLookWith, runCallWith } from "./run-call.ts";
import { thinker } from "./thinker.ts";

const log = logFor("thinker");

/** What a save keeps of the thinker: what it holds, and where making room stands. */
export type SavedThinker = Readonly<{ thinking: Thinking; room: Room }>;

/** `firstRegion`: the number its first region gets. */
export const freshThinker = (firstRegion: number, now: Temporal.Instant, smallLooks: boolean): SavedThinker => ({
  thinking: freshThinking(firstRegion, now),
  room: freshRoom(smallLooks),
});

const now = (): Temporal.Instant => Temporal.Now.instant();

export function createThinker(
  {
    config,
    models,
    messages,
    curator,
    background,
    container,
    changed,
  }: {
    config: Config;
    models: Models;
    messages: Messages;
    curator: Curator;
    background: Background;
    container: Container;
    /** told each time what a save keeps of it has changed */
    changed: () => void;
  },
  from: SavedThinker,
) {
  let { thinking, room } = from;
  const instructions = instructionsFor(config);
  const inbox = messages.thinker;
  /** the thinking with its context as a call has it, part-way through a reply's calls */
  const withContext = (context: Context): Thinking => ({ ...thinking, context });

  const asks = { pause: models.thinker.pause, cleanUp: models.thinker.cleanUp, instructions };
  const { settle, saw, finish, askForView } = settleWith(from, {
    // what arrives
    takeArrivals: () => {
      const of = inbox.arrived();
      return of.length === 0 ? [] : [{ kind: "notifications", of }];
    },
    waitForArrival: inbox.arrival,
    now,

    // what is asked, of the cutter's model and of the thinker's own
    askCutter: askCutterWith(models.cutter),
    askWhatMayLeave: askWhatMayLeaveWith(models.cutter),
    askWhatItIsDoing: askWhatItIsDoingWith(asks),
    letItCleanUp: letItCleanUpWith(asks),

    // what a cut waits for
    waitForFirstLooks: background.firstLooksOf,
    waitUntilLearned: ({ left }, leaving, stop) => background.learned(left + leaving, stop),
    summaryOfWhatLeaves: ({ left }, leaving, stop) => background.frontSummaryOf(left + leaving, stop),
    waitForDreamer: background.dreamerCaughtUp,

    // memory
    recentHistory: curator.recentHistory,
    followWork: curator.follow,
    chooseMemory: async (after, said, stop) => {
      const view = await curator.view(after, said, stop);
      return view.memories;
    },
    chooseMemoryBetweenCuts: async (at, said, stop) => (await curator.viewAdded(at, said, stop)).memories,
    makeSmallLook: async (at, stop) => (await curator.smallLook(at, stop)).memories ?? [],

    chatWithIt: inbox.in,
    // (told only of a real stop, with what it ended on exactly as it said it)
    tellItRested: ({ blocks }) => {
      const last = blocks.findLast((block) => block.kind === "text");
      inbox.rested(last?.kind === "text" ? last.text : "");
    },
    onChange: (nowThinking, nowRoom) => {
      thinking = nowThinking;
      room = nowRoom;
      inbox.kept();
      background.saw(thinking, room.checkpoint !== null && room.checkpoint.leaving !== null);
      changed();
    },
  });

  const toolHandles: Parameters<typeof runCallWith>[0] = {
    tools: () => instructions().tools,
    examples: () => models.thinker.examples(instructions().tools),
    inContainer: container.run,
    writeNote: container.write,
    notesAt: `${container.home}/notes`,
    recall: (args, context, stop) => curator.recall(args, withContext(context), background.firstLookAt, stop),
    memoryBeside: (source, context) => curator.beside(source, withContext(context)),
    memoryCued: async (cues, context, stop) => {
      const words = cues.map((one) => one.cue);
      const { memories } = await curator.cued(words, withContext(context), stop);
      return memories === null ? null : { kind: "view", at: now(), memories, unasked: false, atCut: false };
    },
    other: inbox,
    drawnAs: DRAWN_AS,
    now,
  };
  const runCall = runCallWith(toolHandles);
  const lookForCues = cuesLookWith(toolHandles);

  return {
    async run(stop: AbortSignal): Promise<Ended> {
      try {
        const ask = askModelWith({ model: models.thinker.reply, instructions });
        const numbered = numbersLog("thinker");
        // (`block`: where in its thinking the reply begins)
        const askModel = (context: Context, stop: AbortSignal) =>
          log.during(
            "thinking",
            { block: endOf(thinking) },
            () => {
              // (its context is drawn before the model is asked, and what is new in it is numbered as it is drawn)
              const reply = ask(context, stop);
              numbered(numbersIn(context.ids));
              return reply;
            },
            (reply) => ({ reply }),
          );
        await thinker(from.thinking.context, { askModel, runCall, lookForCues, settle, onStep: saw, stop });
        return { why: "stopped" };
      } catch (error) {
        return stop.aborted ? { why: "stopped" } : endedOn(error);
      } finally {
        await finish();
      }
    },
    state: (): SavedThinker => ({ thinking, room }),
    askForView,
  };
}
