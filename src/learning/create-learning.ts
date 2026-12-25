/**
 * Learning as the run has it. It is shown the thinker's thinking as it goes (`saw`), and from that alone
 * keeps what it needs to learn a region later, when the thinker has long moved on:
 *
 *   the thinking as it stood when the region's last reply was asked for, so the region's steps are shown what the
 *   thinker had then, and not what a dismissal or a cut since has made of it
 *
 *   the state reader's read of each piece of the thinking, for the smells written with the region (`piece-reads.ts`)
 *
 * `learn` then learns one region, start to finish (`learn-region.ts`).
 */

import { basename } from "node:path";
import type { Messages } from "../chat/messages.ts";
import type { Config } from "../config.ts";
import { logFor } from "../log/log.ts";
import type { Models } from "../models.ts";
import type { FirstLook } from "../shared/work-steps.ts";
import type { Store } from "../store/store.ts";
import { instructionsFor } from "../thinker/instructions.ts";
import { endOf, firstHeld, generated, isOwnWork, isReplying, type Region, type Thinking } from "../thinker/room.ts";
import { learner, type RegionDue } from "./learn-region.ts";
import { regionReads } from "./piece-reads.ts";
import { learnedInView, shownTo } from "./shown.ts";

const log = logFor("learning");

/** What the ids of regions are made within: any id will do, so long as it stays. */
const REGIONS = "5d0c1b52-6a0e-4c39-9c0e-7f1c2f0a6b11";

/** The thinking as it stood when a reply was asked for, for the replies regions not yet learned are shown from. */
export type SavedLearning = readonly Thinking[];

export type Learning = ReturnType<typeof createLearning>;

export function createLearning(
  {
    run,
    config,
    store,
    models,
    messages,
  }: {
    run: string;
    config: Config;
    store: Store;
    models: Models;
    messages: Messages;
  },
  from: SavedLearning,
) {
  let askedWith: readonly Thinking[] = from;
  const reads = regionReads(models.stateReader, instructionsFor(config));

  const learnRegion = learner(
    models.learning,
    store,
    {
      working: (due) => reads.working({ from: due.firstBlock, to: due.lastBlock + 1 }),
      of: (due) => reads.of({ from: due.firstBlock, to: due.lastBlock + 1 }),
    },
    models.embedder,
    basename(run),
  );

  /** What a region's steps are shown: the thinking as its last reply was asked with, and after it the work that
   * followed, from the thinking as it stood when the region fell due (`fell`). */
  const shownOf = (due: RegionDue, region: Region, fell: Thinking) => {
    const reply = lastReplyIn(region, fell);
    const had = (reply === null ? undefined : askedWith.findLast((one) => endOf(one) <= reply)) ?? fell;
    const since = fell.context.blocks.slice(Math.max(0, endOf(had) - fell.left));
    // (what followed the region is the piece after it, where the thinking is divided again; else all there is)
    const next = fell.divisions.find((division) => division > region.to);
    return shownTo(
      { ...had.context, blocks: [...had.context.blocks, ...since] },
      {
        id: due.id,
        from: region.from - had.left,
        to: region.to - had.left,
        started: due.started,
        ended: due.ended,
        ...(next === undefined ? {} : { after: next - had.left }),
      },
      (number) => messages.messageOf(number)?.id ?? null,
      learnedInView(store, firstHeld(had), region.number),
    );
  };

  return {
    /** The thinking after a change. `learnedTo`: how many blocks of it are learned; `failed`: told where a state read
     * could not run. */
    saw(thinking: Thinking, learnedTo: number, stop: AbortSignal, failed: (error: Error) => void): void {
      if (isReplying(thinking)) {
        askedWith = [...askedWith.filter((one) => endOf(one) < endOf(thinking)), thinking];
      }
      askedWith = stillNeeded(askedWith, thinking, learnedTo);
      reads.saw(thinking, learnedTo, stop, failed);
    },

    /** Learns a region. `thinking`: as it stood when the region fell due; `filed`: told once the region is filed, when
     * the next may begin. */
    learn(
      region: Region,
      thinking: Thinking,
      looks: readonly FirstLook[],
      stop: AbortSignal,
      filed: () => void,
    ): Promise<void> {
      const due = dueOf(region, thinking, looks);
      const blocks = [due.firstBlock, due.lastBlock];
      return log.during("learning a region", { region: due.number, memory: due.id, blocks }, () =>
        learnRegion(due, () => shownOf(due, region, thinking), stop, filed),
      );
    },

    state: (): SavedLearning => askedWith,
  };
}

/** Those still needed: for each region drawn and not learned, the one its last reply was asked with; and every one
 * since the last region, whose own is not known until it is drawn. */
function stillNeeded(askedWith: readonly Thinking[], thinking: Thinking, learnedTo: number): Thinking[] {
  const regions = thinking.regions.filter((region) => region.from >= learnedTo);
  const drawnTo = regions.at(-1)?.to ?? learnedTo;
  const needed = new Set(
    regions.flatMap((region) => {
      const reply = lastReplyIn(region, thinking);
      return (reply === null ? undefined : askedWith.findLast((one) => endOf(one) <= reply)) ?? [];
    }),
  );
  return askedWith.filter((one) => endOf(one) >= drawnTo || needed.has(one));
}

/** The block a region's last reply begins at (null: none begins in it). */
function lastReplyIn(region: Region, { context, left }: Thinking): number | null {
  const within = context.blocks.slice(0, region.to - left);
  const at = within.findLastIndex(
    (block, index) => index >= region.from - left && isOwnWork(block) && !isOwnWork(within[index - 1]),
  );
  return at < 0 ? null : left + at;
}

/** A region as learning takes it: the id its memory will have, its number, its blocks, when it began (when the thinker
 * began generating it) and ended (when the last of its calls came back, or its last reply began, whichever is later),
 * and its first looks. */
function dueOf(region: Region, thinking: Thinking, looks: readonly FirstLook[]): RegionDue {
  const { context, left } = thinking;
  const { began, last } = generated(thinking, region.from, region.to);
  const cameBack = context.blocks
    .slice(Math.max(0, region.from - left), Math.max(0, region.to - left))
    .flatMap((block) => (block.kind === "result" ? [block.at] : []));
  const ends = [...cameBack, ...(last === null ? [] : [last])];
  const started = began ?? context.at;
  return {
    // (the same each time the region is begun: its steps are shown it, and a request that reads otherwise is not
    // answered from what was kept. In milliseconds, as a time is saved)
    id: Bun.randomUUIDv5(`region ${region.number}, begun ${started.epochMilliseconds}`, REGIONS),
    number: region.number,
    firstBlock: region.from,
    lastBlock: region.to - 1,
    started,
    ended: ends.toSorted(Temporal.Instant.compare).at(-1) ?? null,
    looks,
  };
}
