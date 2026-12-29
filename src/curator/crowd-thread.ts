/**
 * A feeding of the crowd (`crowd-feed.ts`), done in a thread of its own (`crowd-feeder.ts`) so the run goes on
 * meanwhile. The crowd handed in is left as it was; the one that comes back is new. So a feeding is either all there
 * or not there at all: one that is stopped, or whose thread fails, ends without its message or stops going on, gives
 * nothing back.
 *
 * The two sides hear each other through cells both see (`heardCells`): this side sets one when the feeding is to
 * stop, and the feeding adds to the other as it goes on. However a feeding ends, the stop is set, so the feeding's
 * thread and its scoring threads, which each look at it as they wait, end by themselves.
 */

import type { Span } from "../driver/state-reader.ts";
import { type CrowdState, crowdOf } from "./crowd.ts";
import type { CrowdKept, Fed, SmellKept } from "./crowd-feed.ts";
import { BEAT, heardCells, STOP } from "./crowd-scoring.ts";

/** A crowd as it crosses between threads: its places' ids and what of it is kept. */
export type CrowdSent = Readonly<{ ids: readonly string[]; state: CrowdState }>;

/**
 * The thinker's work as it was read, to be fed: the spans the reader gave, in order, those the first new state
 * reaches back over and then the new work's from the one numbered `first`. A state is made at the end of each new one
 * (`nearAlong`); `first` past the last span: there is no new work, and the crowd is only brought over to the store as
 * it now stands.
 */
export type WorkRead = Readonly<{ model: string; spans: readonly Pick<Span, "tokens" | "vector">[]; first: number }>;

/** What the feeding's thread is asked. */
export type Asked = Readonly<{
  path: string;
  kept: CrowdSent | null;
  model: string;
  /** the spans' vectors end to end, each `length` long, and how many tokens each span has */
  vectors: Float32Array;
  tokens: Int32Array;
  length: number;
  first: number;
  /** where the smell is worked out: what it starts from, and how many of the new spans, the first ones, the walkers
   * have had (null: the crowd is caught up) */
  working: Readonly<{ from: SmellKept | null; walked: number }> | null;
  inFront: readonly string[];
  /** how many scoring threads to have beside this one */
  scorers: number;
  heard: Int32Array;
}>;

/** What it answers: the crowd after the feeding and how many steps it took, or why there is none. */
export type Answered =
  | Readonly<{ kept: CrowdSent; steps: number; seconds: Fed["seconds"] }>
  | Readonly<{ failed: string }>;

/** A crowd as it is sent to another thread. */
export function sent({ ids, crowd }: Fed["kept"]): CrowdSent {
  const { places, walkers, total, tired, trail, presenceHolds, smellHolds, lately, steps, fed } = crowd;
  const { wordsLeft, wordsGrown } = crowd;
  return {
    ids,
    state: {
      places,
      walkers,
      total,
      tired,
      trail,
      presenceHolds,
      smellHolds,
      lately,
      steps,
      fed,
      wordsLeft,
      wordsGrown,
    },
  };
}

/**
 * How many scoring threads a feeding has beside its own: with its own, half the machine's cores, and no more than
 * six, so the rest of the run, its containers and whatever else the machine is doing keep theirs. The readings are
 * held once, in memory all the threads see.
 */
export const scorersFor = (cores: number): number => Math.max(1, Math.min(6, Math.floor(cores / 2)) - 1);

/** How often this side looks at whether the feeding is still going on, and how long it may show nothing before it is
 * taken for stuck, in milliseconds. A feeding says it is going on between its parts and at every step; its longest
 * silence is the reading of a large store, some seconds. */
const LOOK = 5_000;
const STUCK = 180_000;

/** The crowd after this work, as `crowdFed` makes it, from the store's file as it stands; and how many steps it took.
 * `working`: the smell is worked out over this work, from where it stood (`from`), the walkers having had the first
 * `walked` of the new spans already; not said: the crowd is caught up. */
export async function crowdFedApart(
  path: string,
  kept: CrowdKept | null,
  work: WorkRead,
  inFront: ReadonlySet<string>,
  stop: AbortSignal,
  working?: Readonly<{ from: SmellKept | null; walked: number }>,
): Promise<Fed & Readonly<{ steps: number }>> {
  stop.throwIfAborted();
  const length = work.spans[0]?.vector.length ?? 0;
  const vectors = new Float32Array(work.spans.length * length);
  const tokens = new Int32Array(work.spans.length);
  for (const [k, span] of work.spans.entries()) {
    vectors.set(span.vector, k * length);
    tokens[k] = span.tokens;
  }
  const heard = heardCells();
  const feeder = new Worker(new URL("./crowd-feeder.ts", import.meta.url).href);
  const { promise, resolve, reject } = Promise.withResolvers<Answered>();
  const stopped = (): void => reject(stop.reason);
  stop.addEventListener("abort", stopped, { once: true });
  feeder.onmessage = ({ data }: MessageEvent<Answered>) => resolve(data);
  feeder.onerror = (event) => reject(new Error(`the crowd's thread failed: ${event.message}`));
  // (a thread that ends having answered has settled this already, and the second settling counts for nothing)
  feeder.addEventListener("close", () => reject(new Error("the crowd's thread ended without answering")));
  let beat = Atomics.load(heard, BEAT);
  let since = performance.now();
  const watch = setInterval(() => {
    const now = Atomics.load(heard, BEAT);
    if (now !== beat) {
      beat = now;
      since = performance.now();
    } else if (performance.now() - since > STUCK) {
      reject(new Error("the crowd's thread stopped going on"));
    }
  }, LOOK);
  try {
    const asked: Asked = {
      path,
      kept: kept === null ? null : sent(kept),
      model: work.model,
      vectors,
      tokens,
      length,
      first: work.first,
      working: working ?? null,
      inFront: [...inFront],
      scorers: scorersFor(navigator.hardwareConcurrency),
      heard,
    };
    // (the spans go over and are not kept here; the crowd is copied, so the one held here stays as it is)
    feeder.postMessage(asked, [vectors.buffer, tokens.buffer]);
    const answered = await promise;
    if ("failed" in answered) {
      throw new Error(`the crowd's thread failed: ${answered.failed}`);
    }
    return {
      kept: { ids: answered.kept.ids, crowd: crowdOf(answered.kept.state) },
      steps: answered.steps,
      seconds: answered.seconds,
    };
  } finally {
    clearInterval(watch);
    stop.removeEventListener("abort", stopped);
    // (whatever is still running of the feeding hears this and ends; a thread that has answered has ended its
    // scoring threads already)
    Atomics.store(heard, STOP, 1);
    feeder.terminate();
  }
}
