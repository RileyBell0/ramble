/**
 * The dreamer as the run has it: when a look is due, the look itself (`dream.ts`), and how it keeps out of the thinker's
 * way at a cut. A look runs beside everything else, one at a time; and so do the follow-ups looks propose, which nothing
 * waits for and which give way to a look: one is begun while no look is under way, and lands after any that begins
 * meanwhile.
 *
 * It may begin at any time, but it writes nothing while the thinker waits at a cut with its new view not yet made
 * (`gate.ts`). And at a cut, where a look is under way and the next is due already, the thinker waits for that look
 * to end before its view is chosen (`waitAtCut`).
 */

import { basename } from "node:path";
import { settledBefore } from "../curator/recent-history.ts";
import { summariseMemories } from "../learning/summarise.ts";
import { machineNow } from "../lib/dates.ts";
import { endedOn } from "../lib/ended.ts";
import { Watch } from "../lib/watch.ts";
import { logFor } from "../log/log.ts";
import type { Models } from "../models.ts";
import type { Store } from "../store/store.ts";
import type { Thinking } from "../thinker/room.ts";
import { dreamer } from "./dream.ts";
import { LookGate } from "./gate.ts";
import { cadenceOn, followUpWaiting } from "./marks.ts";

const log = logFor("dreamer");

/** How many regions leave the thinker's recent history between looks. */
export const LOOK_EVERY = 4;

export type DreamerPart = ReturnType<typeof createDreamer>;

export function createDreamer({ run, store, models }: { run: string; store: Store; models: Models }) {
  const cadence = cadenceOn(store, machineNow);
  const gate = new LookGate(false);
  /** the look under way: the last region it goes through, once it has said (null: none is under way) */
  const under = new Watch<Readonly<{ through: number | null }> | null>(null);
  /** how many regions had settled when the last look that was not made began: the next is begun only once a look's
   * worth more have */
  let notMadeAt: number | null = null;

  /** whether a follow-up is under way */
  let following = false;

  const looks = dreamer({
    db: store,
    model: models.dreamer.look,
    summarise: (memories, stop) => summariseMemories(store, models.dreamer.summaries, models.embedder, memories, stop),
    embed: models.embed,
    clock: machineNow,
    runId: basename(run),
    named: (id, regions, through) => {
      under.set({ through });
      log.happened("a look begins", { look: id, regions, through });
    },
    gate: (write, stop) => log.during("waiting to write", {}, () => gate.through(write, stop)),
    gateBehind: (write, stop) => log.during("waiting to write", {}, () => afterLooks(write, stop)),
  });

  /** `write`, once the gate is open and no look is under way */
  async function afterLooks<T>(write: () => T, stop: AbortSignal): Promise<T> {
    for (;;) {
      await under.until((one) => one === null, stop);
      // (one may have begun while the gate was shut)
      const wrote = await gate.through(() => (under.get() === null ? { it: write() } : null), stop);
      if (wrote !== null) {
        return wrote.it;
      }
    }
  }

  return {
    /** A look, where one is due and none is under way (null: not now). It resolves as the look ends. One that fails is
     * a look not made, and the work goes on; only a refusal rejects, as any part's does. */
    lookIfDue(thinking: Thinking, stop: AbortSignal): Promise<void> | null {
      if (under.get() !== null) {
        return null;
      }
      const settled = cadence.since(settledBefore(store, thinking));
      if (settled < LOOK_EVERY || (notMadeAt !== null && settled - notMadeAt < LOOK_EVERY)) {
        return null;
      }
      under.set({ through: null });
      return log
        .during("a look", {}, () => looks.look(settledBefore(store, thinking), stop))
        .then(
          () => {
            notMadeAt = null;
          },
          (error: unknown) => {
            notMadeAt = settled;
            if (endedOn(error).why === "refused") {
              throw error;
            }
          },
        )
        .finally(() => under.set(null));
    },

    /** The next follow-up waiting, where neither one nor a look is under way (null: not now). It resolves as it ends; only a refusal or a
     * stop rejects. */
    followUpIfWaiting(stop: AbortSignal): Promise<void> | null {
      const waiting = following || under.get() !== null ? null : followUpWaiting(store);
      if (waiting === null) {
        return null;
      }
      following = true;
      return log
        .during("a follow-up", {}, () => looks.followUp(waiting, stop))
        .finally(() => {
          following = false;
        });
    },

    /** told as each region is learned: the first starts the count its looks are due by */
    regionLearned: (): void => cadence.learned(),

    /** told whether the thinker waits at a cut now, what leaves chosen and its new view not made */
    atCut: (is: boolean): void => gate.saw(is),

    /** at a cut (`after`: the thinking as the cut leaves it): a look under way waited for, where the regions now left
     * the recent history make the next due */
    async waitAtCut(after: Thinking, stop: AbortSignal): Promise<void> {
      const now = under.get();
      if (now === null || now.through === null) {
        return;
      }
      if (cadence.after(now.through, settledBefore(store, after)) >= LOOK_EVERY) {
        await gate.openWhile(() => under.until((one) => one !== now, stop));
      }
    },
  };
}
