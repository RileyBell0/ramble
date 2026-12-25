/**
 * The background work. It is shown the thinking after every change (`saw`) and each time does whatever is due:
 *
 *   first looks   a source met for the first time is looked at, side by side with everything else
 *   learning      each region once the thinker has thought past it and every first look from it or before is in;
 *                 regions are learned beside each other, the next begun once the one before is filed, and
 *                 written in order
 *   summaries     the summary that stands at the front once a region is cut, begun beside its learning
 *   the dreamer   a look, once enough regions have left the thinker's recent history; beside the rest, one at a time;
 *                 and beside that the follow-ups its looks propose, one at a time
 *
 * The thinker waits on what it has done at a cut (`firstLooksOf` and those after it). Blocks of the thinking are counted
 * from its very beginning, as the thinker counts them (`Thinking.left`, `Thinking.divisions`).
 */

import type { Messages } from "../chat/messages.ts";
import type { DreamerPart } from "../dreamer/create-dreamer.ts";
import type { Learning } from "../learning/create-learning.ts";
import { hasMemory, keptAs, metKeptAs } from "../learning/met.ts";
import { type Ended, endedOn } from "../lib/ended.ts";
import { Watch } from "../lib/watch.ts";
import { xmlOf } from "../lib/xml.ts";
import { apart, logFor } from "../log/log.ts";
import type { Models } from "../models.ts";
import { renderOpened } from "../shared/context/render.ts";
import type { Source } from "../shared/context/types.ts";
import { textOf } from "../shared/messages.ts";
import { openedOf } from "../shared/opened.ts";
import { holdsMessages, recallAsked } from "../shared/tools/results.ts";
import type { FirstLook } from "../shared/work-steps.ts";
import { lastRegionIn, type Store } from "../store/store.ts";
import { DRAWN_AS } from "../thinker/ask-model.ts";
import { type Region, type Thinking, thoughtPast } from "../thinker/room.ts";
import { callsToRun } from "../thinker/thinker.ts";
import { beganWork, firstLook as lookAtFirst, metOf } from "./first-look/first-look.ts";
import { frontSummaryBy } from "./front-summary.ts";

const log = logFor("background");

/** A source met: what it is known by, the source as the thinker holds it, and the block it was met in. `brief`: it is
 * what the thinker itself asked or sent (a recall, a message to the speaker), which gets a brief look. */
export type Met = Readonly<{ key: string; source: Source; at: number; callId: string | null; brief: boolean }>;

/** What the work has done. */
export type Working = Readonly<{
  /** how many blocks of the thinking, from its beginning, are learned */
  learnedTo: number;
  /** the first looks finished, of sources met in blocks not yet learned */
  looks: readonly Readonly<{ met: Met; look: FirstLook }>[];
  /** the summary of each region, by where it ends: what stands at the front once it is cut */
  fronts: Readonly<Record<number, string>>;
}>;

export const freshWork: Working = { learnedTo: 0, looks: [], fronts: {} };

export type Background = ReturnType<typeof createBackground>;

export function createBackground(
  {
    store,
    learning,
    dreamer,
    models,
    messages,
    changed,
  }: {
    store: Store;
    learning: Learning;
    dreamer: DreamerPart;
    models: Models;
    messages: Messages;
    /** told whenever what it has done changes, for the save */
    changed: () => void;
  },
  from: Working,
) {
  const progress = new Watch(from);
  const ended = Promise.withResolvers<Ended>();
  const under = new AbortController();
  /** the stop its steps are given, once it is running (null: not yet, and nothing is begun) */
  let stopped: AbortSignal | null = null;

  // -- its steps ---------------------------------------------------------------------------------------------------------
  const isKept = (source: Parameters<typeof metKeptAs>[0]): boolean => hasMemory(store, metKeptAs(source));
  const firstLook = (met: Met, thinking: Thinking, stop: AbortSignal): Promise<FirstLook> =>
    log.during(
      "a first look",
      { source: met.key, block: met.at },
      () => lookAt(met, thinking, stop),
      (look) => ({ look }),
    );
  const lookAt = (met: Met, thinking: Thinking, stop: AbortSignal): Promise<FirstLook> => {
    const message = met.source.is === "message" ? messages.messageOf(met.source.id) : undefined;
    const whole =
      message === undefined
        ? undefined
        : {
            id: message.id,
            text: textOf(message),
            shown: xmlOf(renderOpened(openedOf(message), met.source.at, DRAWN_AS)),
          };
    const model = met.brief ? models.briefLook : models.firstLook;
    return lookAtFirst(model, metOf(met, thinking, whole), beganWork(met, thinking), isKept, stop);
  };
  const summarise = frontSummaryBy(models.frontSummary);
  const frontSummary = (region: Region, thinking: Thinking, stop: AbortSignal): Promise<string> =>
    log.during(
      "summarising a region for the front",
      { region: region.number },
      () => summarise(region, thinking, stop),
      (text) => ({ text }),
    );
  const learn = async (
    region: Region,
    thinking: Thinking,
    looks: readonly FirstLook[],
    stop: AbortSignal,
    filed: () => void,
  ): Promise<void> => {
    await learning.learn(region, thinking, looks, stop, filed);
    dreamer.regionLearned();
  };

  // -- what is under way -------------------------------------------------------------------------------------------------
  let thinking: Thinking | null = null;
  /** each region's thinking as it stood when it fell due, by where it ends */
  const dueAs = new Map<number, Thinking>();
  const looking = new Set<string>();
  const summarising = new Set<number>();
  /** the regions whose learning is under way, oldest first */
  const flying: { region: Region; filed: boolean; going: Promise<void> }[] = [];
  let dreaming: Promise<void> | null = null;
  let following: Promise<void> | null = null;
  /** the first looks and the front summaries under way */
  const small = new Set<Promise<void>>();
  const underWay = (one: Promise<void>): void => {
    small.add(one);
    void one.finally(() => small.delete(one));
  };

  const set = (change: (now: Working) => Working): void => {
    progress.set(change(progress.get()));
    changed();
  };
  const failed = (error: unknown): void => {
    if (stopped?.aborted !== true) {
      under.abort(new Error("the work ended"));
      ended.resolve(endedOn(error));
    }
  };

  /** A region's summary begun, where it has none and none is under way. */
  const summariseOnce = (region: Region, thinking: Thinking, stop: AbortSignal): void => {
    if (region.to in progress.get().fronts || summarising.has(region.to)) {
      return;
    }
    summarising.add(region.to);
    underWay(
      frontSummary(region, thinking, stop).then((text) => {
        summarising.delete(region.to);
        set((now) => ({ ...now, fronts: { ...now.fronts, [region.to]: text } }));
        next();
      }, failed),
    );
  };

  /** Whatever is due now, begun. Nothing here is awaited: each thing begun calls this again as it ends. */
  // (what it begins is part of nothing under way: a region filed begins the next, which is no part of it)
  const next = apart((): void => {
    const seen = thinking;
    const stop = stopped;
    if (seen === null || stop === null || stop.aborted) {
      return;
    }
    // (learning first: it keeps what a region begun just below may need)
    learning.saw(seen, progress.get().learnedTo, stop, failed);
    const settledCalls = callsToRun(seen.context).length === 0;

    // first looks
    for (const met of newlyMet(seen, progress.get(), looking)) {
      looking.add(met.key);
      underWay(
        firstLook(met, seen, stop).then((look) => {
          looking.delete(met.key);
          set((now) => ({ ...now, looks: [...now.looks, { met, look }] }));
          next();
        }, failed),
      );
    }

    // each region the thinker has thought past is due, as the thinking stands now (never with a call waiting to run:
    // learning is not shown a call without its result)
    const regions = regionsOf(seen, progress.get());
    for (const region of settledCalls ? regions.filter((one) => thoughtPast(one, seen)) : []) {
      if (!dueAs.has(region.to)) {
        dueAs.set(region.to, seen);
      }
    }

    // the next region not yet begun, with its summary beside it: begun once the newest under way is filed, however
    // many are under way
    const begunTo = flying.at(-1)?.region.to ?? progress.get().learnedTo;
    // (a region may be learned before its summary is back: where the run stopped between, it is made again)
    for (const learned of seen.regions.filter((one) => one.to <= progress.get().learnedTo)) {
      summariseOnce(learned, seen, stop);
    }
    const region = regions.find((one) => one.from >= begunTo);
    const dueAt = region === undefined ? undefined : dueAs.get(region.to);
    if (region !== undefined && dueAt !== undefined && (flying.at(-1)?.filed ?? true)) {
      summariseOnce(region, dueAt, stop);
      // (its own looks: those of the regions before it go with them)
      const within = (met: Met): boolean => met.at < region.to;
      const own = (met: Met): boolean => within(met) && met.at >= begunTo;
      // (every source met in it or before has had its first look; and the region before it has its summary, which
      // this one's learning is shown at the front)
      const stillLooking = newlyMet(dueAt, progress.get(), new Set()).some(within);
      const before = region.from === 0 || region.from in progress.get().fronts;
      if (!stillLooking && before) {
        const looks = progress.get().looks.filter((one) => own(one.met));
        const flight = { region, filed: false, going: Promise.resolve() };
        flight.going = learn(
          region,
          dueAt,
          looks.map((one) => one.look),
          stop,
          () => {
            flight.filed = true;
            next();
          },
        ).then(() => {
          // (written: each is written only after the one before it, so it is the oldest under way)
          flying.splice(flying.indexOf(flight), 1);
          dueAs.delete(region.to);
          set((now) => ({ ...now, learnedTo: region.to, looks: now.looks.filter((one) => !within(one.met)) }));
          next();
        }, failed);
        flying.push(flight);
      }
    }

    // a dreamer's look, where one is due
    const look = dreamer.lookIfDue(seen, stop);
    if (look !== null) {
      dreaming = look.then(next, failed);
    }
    const further = dreamer.followUpIfWaiting(stop);
    if (further !== null) {
      following = further.then(next, failed);
    }
  });

  return {
    /** the work, until the stop, or until one of its steps fails */
    run(stop: AbortSignal): Promise<Ended> {
      stopped = AbortSignal.any([stop, under.signal]);
      const onStop = (): void => ended.resolve({ why: "stopped" });
      if (stop.aborted) {
        onStop();
      }
      stop.addEventListener("abort", onStop, { once: true });
      next();
      return ended.promise;
    },
    /** the thinking after a change; `atCut`: the thinker waits at a cut, what leaves chosen and its view not made */
    saw(now: Thinking, atCut: boolean): void {
      thinking = now;
      dreamer.atCut(atCut);
      next();
    },
    /** resolves once everything under way has settled, after a stop */
    async settle(): Promise<void> {
      await Promise.allSettled([...flying.map((one) => one.going), dreaming, following, ...small]);
    },
    state: (): Working => progress.get(),

    /** the first look at a source, once one under way is done; null: there is none of one not yet learned */
    async firstLookAt(source: Source, stop: AbortSignal): Promise<FirstLook | null> {
      const key = keyOf(source);
      const { looks } = await progress.until(() => !looking.has(key), stop);
      return looks.find((one) => one.met.key === key)?.look ?? null;
    },

    // -- what a cut waits for ------------------------------------------------------------------------------------------
    /** the first look of each of these sources, which are about to leave */
    async firstLooksOf(sources: readonly Source[], stop: AbortSignal): Promise<void> {
      const names = sources.flatMap((source) => keptAs(source) ?? []);
      await progress.until(
        (now) =>
          names.every((name) => now.looks.some((one) => keptAs(one.met.source) === name) || hasMemory(store, name)),
        stop,
      );
    },
    /** the thinking learned up to this block */
    async learned(to: number, stop: AbortSignal): Promise<void> {
      await progress.until((now) => now.learnedTo >= to, stop);
    },
    /** the summary of the region that ends at this block */
    frontSummaryOf: async (to: number, stop: AbortSignal): Promise<string | null> =>
      (await progress.until((now) => to in now.fronts, stop)).fronts[to] ?? null,
    /** a dreamer's look that is behind (`after`: the thinking as the cut leaves it) */
    dreamerCaughtUp: (after: Thinking, stop: AbortSignal): Promise<void> => dreamer.waitAtCut(after, stop),
  };
}

/** The work as saved, with every region the store holds counted as learned. A region is written first and the save made
 * after, so a run that died between the two would learn it again. */
export function learnedInStore(working: Working, thinking: Thinking, store: Store): Working {
  const last = lastRegionIn(store);
  const learnedTo = regionsOf(thinking, working).findLast((region) => region.number <= last)?.to ?? working.learnedTo;
  return { ...working, learnedTo, looks: working.looks.filter((one) => one.met.at >= learnedTo) };
}

// -- what is due, read off the thinking --------------------------------------------------------------------------------

/** The regions not yet learned, oldest first (the thinker lets whole regions go at a cut, so what is learned always
 * ends where a region does). */
export function regionsOf(thinking: Thinking, working: Working): Region[] {
  return thinking.regions.filter((region) => region.from >= working.learnedTo);
}

/**
 * The sources met in blocks not yet learned, each once, where it was first met: what a call brought in and the
 * thinker holds (a file, a tool's output), and each message it has opened (one shown whole as it arrived is opened
 * then; one opened later, where its word came). None whose look is finished, or among `looking`. (One met again after
 * its block was learned is met here too: the look itself finds that the store has a memory of it.)
 */
export function newlyMet(thinking: Thinking, working: Working, looking: ReadonlySet<string>): Met[] {
  const met = new Map<string, Met>();
  thinking.context.blocks.forEach((block, index) => {
    const at = thinking.left + index;
    if (at < working.learnedTo) {
      return;
    }
    // (a recall and a message the thinker sent are sources to learn of too: a recall it does not hold, and what it
    // sent it holds as the result of its call)
    const call =
      block.kind === "result"
        ? thinking.context.blocks.find((one) => one.kind === "call" && one.id === block.callId)
        : undefined;
    const asked = call?.kind === "call" ? recallAsked(call) : null;
    const sent = block.kind === "result" ? /^C(\d+)$/.exec(block.attrs["sent"] ?? "") : null;
    const unheld: Source[] =
      block.kind !== "result"
        ? []
        : asked !== null && asked.kind === "result"
          ? [{ ...block, is: "result", attrs: { tool: asked.tool, arguments: JSON.stringify(asked.arguments) } }]
          : sent
            ? [{ ...block, is: "message", id: Number(sent[1]), attrs: { in: "", from: "thinker" } }]
            : [];
    const sources: Source[] =
      unheld.length > 0
        ? unheld
        : // (a result that opened messages is no source of its own here: each message is, where its word came)
          block.kind === "result" && block.is !== null && !holdsMessages(block)
          ? [block]
          : block.kind === "notifications"
            ? block.of
                .filter((one) => one.opened)
                .map((one) => ({
                  id: one.id,
                  is: "message" as const,
                  attrs: { in: one.in, from: one.from },
                  at: one.sent,
                  text: one.start,
                  beside: null,
                  dismissed: false,
                }))
            : [];
    for (const source of sources) {
      const key = keyOf(source);
      if (!met.has(key)) {
        met.set(key, {
          key,
          source,
          at,
          callId: block.kind === "result" ? block.callId : null,
          brief: unheld.length > 0,
        });
      }
    }
  });
  const begun = new Set([...looking, ...working.looks.map((one) => one.met.key)]);
  return [...met.values()].filter((one) => !begun.has(one.key));
}

/** What a source is known by: what it is and its attributes (a file's path; a result's tool and arguments). */
function keyOf(source: Source): string {
  if (source.is === "message") {
    return `message ${source.id}`;
  }
  return `${source.is} ${JSON.stringify(Object.entries(source.attrs).toSorted(([a], [b]) => a.localeCompare(b)))}`;
}
