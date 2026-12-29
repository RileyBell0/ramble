/**
 * States scored across threads: the readings' vectors lie in memory every thread sees, and each state's scoring is
 * shared out among scoring threads (`crowd-scorer.ts`) and the thread that asks, a run of readings at a time. Each
 * reading's likeness is worked out by itself (`likeness.ts`), so the numbers are those one thread would make.
 *
 * One scoring is under way at a time, but there are two rows of likenesses (slots), used turn about, so the next
 * state is being scored while what the last one came to is still being read and given to the crowd. One cell says
 * which slot is being worked and which run of readings is next: a thread takes a run by adding one to it, and reads
 * both from what it held before.
 *
 * The scoring threads are told when to leave, and every thread is told of a stop through cells all of them see
 * (`heard`), which each looks at as it waits, so that nothing depends on a thread that is asleep being ended from
 * outside. Nothing waits on another thread without limit: a run of readings that a scoring thread took and never
 * finished (the thread died) fails the scoring once nothing has been done for `STALLED` milliseconds.
 */

import { askInto, likenessesInto } from "./likeness.ts";
import { type Readings, type Scoring, scoredFrom } from "./roots.ts";

/** How many readings a thread takes at a time: about a millisecond's work. */
const RUN = 256;

/** The cells of `turn`. */
const NEXT = 0;
const DONE = 1;
const WOKEN = 2;
const LEAVE = 3;
/** In the cell `NEXT`, the slot is above this many runs. */
const SLOT = 1 << 24;

/** The cells of what a feeding hears and says across threads (`heard`): `STOP`, set when it is to stop; `BEAT`, added
 * to as it goes on, for whoever waits for it to see that it does. */
export const STOP = 0;
export const BEAT = 1;
export const heardCells = (): Int32Array => new Int32Array(new SharedArrayBuffer(2 * 4));

/** What the threads share: the readings, the two slots, and whose turn it is. */
export type Shared = Readonly<{
  heard: Int32Array;
  vectors: Float32Array;
  sizes: Float64Array;
  mean: Float64Array;
  /** each slot's state, with the mean off it */
  asks: Float64Array;
  /** each slot's state's size squared */
  sizesAsked: Float64Array;
  /** each slot's likenesses, one a reading */
  near: Float64Array;
  /** `NEXT`: the slot being worked and the next run of its readings to take; `DONE`: how many of its runs are done;
   * `WOKEN`: counts the scorings begun, for a thread with nothing to take to sleep on; `LEAVE`: set when the scoring
   * threads are to end */
  turn: Int32Array;
  readings: number;
}>;

const runsOf = (shared: Shared): number => Math.ceil(shared.readings / RUN);

/** Runs of the scoring under way taken and done, until none is left to take. */
export function takeRuns(shared: Shared): void {
  const { vectors, sizes, mean, asks, sizesAsked, near, turn, readings } = shared;
  const runs = runsOf(shared);
  const length = mean.length;
  for (;;) {
    const held = Atomics.add(turn, NEXT, 1);
    const run = held % SLOT;
    if (run >= runs) {
      return;
    }
    const slot = Math.floor(held / SLOT);
    const ask = asks.subarray(slot * length, (slot + 1) * length);
    const from = run * RUN;
    likenessesInto(
      near,
      slot * readings,
      ask,
      sizesAsked[slot] ?? 0,
      vectors,
      sizes,
      mean,
      from,
      Math.min(readings, from + RUN),
    );
    if (Atomics.add(turn, DONE, 1) + 1 === runs) {
      Atomics.notify(turn, DONE);
    }
  }
}

/** A scoring thread's whole life: runs taken while there are any, then asleep until another scoring is begun, until
 * it is told to leave or the feeding is told to stop. It wakes now and then to look, so it ends by itself even where
 * the thread that would have told it to leave is gone. */
export function scoreUntilLeft(shared: Shared): void {
  for (;;) {
    const woken = Atomics.load(shared.turn, WOKEN);
    if (Atomics.load(shared.turn, LEAVE) !== 0 || Atomics.load(shared.heard, STOP) !== 0) {
      return;
    }
    takeRuns(shared);
    Atomics.wait(shared.turn, WOKEN, woken, LOOK_AGAIN);
  }
}

/** The feeding was told to stop. */
export class FeedingStopped extends Error {}

const sharedFloats = (length: number): Float32Array => new Float32Array(new SharedArrayBuffer(length * 4));
const sharedDoubles = (length: number): Float64Array => new Float64Array(new SharedArrayBuffer(length * 8));

/** How long a waiting thread waits before it looks again at whether it has been told to stop, in milliseconds. */
const LOOK_AGAIN = 200;

/** How long the asking thread waits with no run of readings finished before it takes a scoring thread for dead, in
 * milliseconds. A run is about a millisecond's work, so this is far longer than a live thread could take. */
const STALLED = 30_000;

/** A feeding's thread collects the memory it has let go of at every so many of its steps: each step's nearnesses are
 * some megabytes made and dropped, and a thread that only computes does not otherwise give them back until the
 * feeding is over, by when they have come to more than the readings themselves. */
const COLLECT_EVERY = 16;

/** States scored by this thread and `threads` more beside it. Only a thread that may wait can ask: not a run's main
 * one. `heard`: cells every thread sees (`heardCells`); once its `STOP` is set a `heed` or a `finish` throws
 * `FeedingStopped`, and each `heed` adds to its `BEAT`. */
export const acrossThreads = (threads: number, heard: Int32Array): Scoring => ({
  heed: () => {
    if (Atomics.add(heard, BEAT, 1) % COLLECT_EVERY === 0) {
      Bun.gc(true);
    }
    if (Atomics.load(heard, STOP) !== 0) {
      throw new FeedingStopped("the feeding was stopped");
    }
  },
  floats: sharedFloats,
  over: (readings: Readings) => {
    const count = readings.of.length;
    const length = readings.mean.length;
    const sizes = sharedDoubles(count);
    sizes.set(readings.sizes);
    const mean = sharedDoubles(length);
    mean.set(readings.mean);
    const shared: Shared = {
      heard,
      vectors: readings.vectors,
      sizes,
      mean,
      asks: sharedDoubles(2 * length),
      sizesAsked: sharedDoubles(2),
      near: sharedDoubles(2 * count),
      turn: new Int32Array(new SharedArrayBuffer(4 * 4)),
      readings: count,
    };
    const runs = runsOf(shared);
    // (nothing to take until a scoring is begun)
    Atomics.store(shared.turn, NEXT, runs);
    const scorers = Array.from({ length: threads }, () => {
      const scorer = new Worker(new URL("./crowd-scorer.ts", import.meta.url).href);
      scorer.postMessage(shared);
      return scorer;
    });
    /** the slot of the scoring under way (null: none is) */
    let under: number | null = null;
    let last = 1;
    return {
      begin(now) {
        if (under !== null) {
          throw new Error("a scoring is under way already");
        }
        under = 1 - last;
        last = under;
        shared.sizesAsked[under] = askInto(shared.asks.subarray(under * length, (under + 1) * length), now, mean);
        Atomics.store(shared.turn, DONE, 0);
        Atomics.store(shared.turn, NEXT, under * SLOT);
        Atomics.add(shared.turn, WOKEN, 1);
        Atomics.notify(shared.turn, WOKEN);
      },
      finish() {
        const slot = under;
        if (slot === null) {
          throw new Error("no scoring was begun");
        }
        // (this thread takes runs too, then waits for those the others took)
        takeRuns(shared);
        let since = performance.now();
        for (let done = Atomics.load(shared.turn, DONE); done < runs; ) {
          if (Atomics.load(heard, STOP) !== 0) {
            throw new FeedingStopped("the feeding was stopped");
          }
          Atomics.wait(shared.turn, DONE, done, LOOK_AGAIN);
          const now = Atomics.load(shared.turn, DONE);
          if (now !== done) {
            since = performance.now();
          } else if (performance.now() - since > STALLED) {
            throw new Error("a scoring thread took readings to score and did not finish them");
          }
          done = now;
        }
        if (Atomics.load(heard, STOP) !== 0) {
          throw new FeedingStopped("the feeding was stopped");
        }
        under = null;
        return () => scoredFrom(readings, shared.near, slot * count);
      },
      close() {
        Atomics.store(shared.turn, LEAVE, 1);
        Atomics.add(shared.turn, WOKEN, 1);
        Atomics.notify(shared.turn, WOKEN);
        for (const scorer of scorers) {
          scorer.terminate();
        }
      },
    };
  },
});
