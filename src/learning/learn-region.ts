/**
 * Learning one region, start to finish. The steps, in the order they run:
 *
 *   jot ──► file ──┬─► link ──────┐
 *                  └─► reinforce ─┤
 *                                 ├─► resolve ──► summarise ──► write
 *   first looks (made earlier) ───┘
 *
 * The first four ask a model and give back what it said. Resolve turns all of that into the plan: the memories,
 * entries and links to make (`plan.ts`). Summarise gives each memory the plan changes its summary, from the memory as
 * the plan leaves it. Write writes the plan and decides nothing.
 *
 * Regions are learned beside each other. A region reads of the one before it only what that one filed (its entries,
 * the memories it began), so it begins once the one before is filed, while that one's Link, Reinforce and summaries
 * still run. Nothing of a region is written until all of it is, in one transaction, and regions are written in order:
 *
 *   region 1   jot ─ file ─┬─ link / reinforce ─ resolve ─ summarise ─ write
 *   region 2               └─ jot ─ file ─┬─ link / reinforce ─────────────── resolve ─ summarise ─ write
 *   region 3                              └─ jot ─ file ─ ...
 *
 * So what a region is shown of those before it that are not written yet is drawn with each laid over the store as
 * filed, oldest first, in a transaction that is rolled back once the drawing is made.
 *
 * The dreamer runs beside all this. Where a look of its lands between resolve and write, both are done again.
 */

import { secondsOf } from "../lib/dates.ts";
import { logFor } from "../log/log.ts";
import { numbersLog } from "../log/numbers.ts";
import type { Asking } from "../shared/look.ts";
import { dreamerLandings } from "../store/steps.ts";
import { rolledBack, type Store } from "../store/store.ts";
import { file } from "./file.ts";
import { jot } from "./jotting.ts";
import type { Learned, Region } from "./learned.ts";
import { link } from "./link.ts";
import type { NewSummary, Plan } from "./plan.ts";
import type { PieceRead } from "./readings.ts";
import { reinforce } from "./reinforce.ts";
import { type NewId, resolve } from "./resolve.ts";
import { spotsOf } from "./spots.ts";
import { type Embedder, summarise } from "./summarise.ts";
import { writePlan } from "./write-plan.ts";

const log = logFor("learning");

/** The models the steps ask. */
type Models = Readonly<{ jotting: Asking; filing: Asking; linking: Asking; summaries: Asking }>;

/** A region as the work hands it over: everything but what its steps are shown, which is drawn here, once the region
 * before it is filed. */
export type RegionDue = Omit<Region, "view" | "working" | "recent" | "sources">;

/** What a region's steps are shown, drawn from the store as it stands when asked. */
type Shown = Pick<Region, "view" | "working" | "recent" | "sources">;

/** A region under way, as the next one waits on it. */
type UnderWay = {
  /** the region before it; null: none was under way when it began */
  before: UnderWay | null;
  /** the plan as filed (with nothing of Link's or Reinforce's), once it is filed: what is laid over the store for the
   * regions after it until it is written */
  asFiled: Plan | null;
  written: boolean;
  /** settles once it is filed, and once it is written; each rejects where it failed or was stopped first */
  filed: Promise<void>;
  wrote: Promise<void>;
};

/** The state reader's side of a region: its working as its reads will give it (null: none of it was read), known
 * before they answer, and the reads themselves, once they are back. */
type Reads = Readonly<{
  working(due: RegionDue): string | null;
  of(due: RegionDue): Promise<readonly PieceRead[]>;
}>;

/**
 * The run's learning. `learn` takes regions in order, each with `shownOf`: what its steps are shown (the thinker's
 * context as it had it, and the sources its work met), drawn from the store when asked. `filed` is told once a region
 * is filed, when the next may begin.
 */
export function learner(models: Models, store: Store, reads: Reads, embedder: Embedder | null, runId: string) {
  let newest: UnderWay | null = null;

  /** `read`, with every region before this one that is not written yet laid over the store as filed, oldest first */
  const over = <T>(before: UnderWay | null, read: () => T): T => {
    const unwritten: Plan[] = [];
    for (let one = before; one !== null && !one.written; one = one.before) {
      if (one.asFiled !== null) {
        unwritten.unshift(one.asFiled);
      }
    }
    if (unwritten.length === 0) {
      return read();
    }
    return rolledBack(store, () => {
      for (const plan of unwritten) {
        writePlan(store, plan, [], "as filed");
      }
      return read();
    });
  };

  return async function learn(
    due: RegionDue,
    shownOf: () => Shown,
    stop: AbortSignal,
    filed: () => void,
  ): Promise<void> {
    const before = newest;
    const isFiled = Promise.withResolvers<void>();
    const wrote = Promise.withResolvers<void>();
    // (a region that fails is seen to by the work, which stops the rest: nothing waits on these unhandled)
    isFiled.promise.catch(() => {});
    wrote.promise.catch(() => {});
    const here: UnderWay = { before, asFiled: null, written: false, filed: isFiled.promise, wrote: wrote.promise };
    newest = here;
    // a row's id is the same however often the region is made, so the plan as filed and the plan written name the same
    // rows, and so do a region stopped part-way and the same one begun again
    const newId: NewId = (key) => Bun.randomUUIDv5(key, due.id);

    try {
      // what it is shown, once the region before is filed
      await log.during("waiting for the region before to be filed", {}, async () => before?.filed);
      stop.throwIfAborted();
      const shown = over(before, shownOf);
      // (the filing step places each jotting in the region's working as the state reader's reads will have it, so a
      // learning found is a learning placed; where nothing of it was read, in its prose)
      const region: Region = { ...due, ...shown, working: reads.working(due) ?? shown.working };
      const { view, working } = region;
      numbersLog("learning")(
        new Map(
          [...view.handles].flatMap(([handle, named]) =>
            named === null || "source" in named ? [] : [[handle, "entry" in named ? named.entry : named.memory]],
          ),
        ),
      );

      // gather
      const jotted = await log.during(
        "jotting",
        {},
        () => jot(models.jotting, view, stop),
        (out) => ({ jotted: out }),
      );
      const filedAs = await log.during(
        "filing",
        {},
        () => file(models.filing, view, jotted, working, stop),
        (out) => ({ filed: out }),
      );
      const nothingYet = { linked: [], reinforced: { kept: [], groups: [] } };
      here.asFiled = over(before, () => resolve({ region, filed: filedAs, ...nothingYet }, store, newId));
      isFiled.resolve();
      filed();
      const [linked, reinforced] = await Promise.all([
        log.during(
          "linking",
          {},
          () => link(models.linking, view, filedAs, stop),
          (out) => ({ linked: out }),
        ),
        log.during(
          "reinforcing",
          {},
          () => reinforce(models.linking, view, filedAs, secondsOf(region.ended ?? region.started), stop),
          (out) => ({ reinforced: out }),
        ),
      ]);

      // combine
      const learned: Learned = { region, filed: filedAs, linked, reinforced };

      // resolve, summarise, write: once the region before is written, so the store is as this one will find it
      await log.during("waiting for the region before to be written", {}, async () => before?.wrote);
      stop.throwIfAborted();
      const pieces = await log.during("waiting for the state reads", {}, () => reads.of(due));
      let had: readonly NewSummary[] = [];
      for (;;) {
        const landed = dreamerLandings(store);
        const plan = resolve(learned, store, newId);
        const spots = await log.during("placing first looks", {}, () => spotsOf(plan.smells.looked, working));
        const { summaries, notMade } = await log.during(
          "summarising",
          {},
          () => summarise(plan, store, models.summaries, embedder, stop, had),
          (out) => ({ memories: out.summaries.map((one) => one.memory), notMade: out.notMade }),
        );
        stop.throwIfAborted();
        // (a dreamer's look may land while the summaries are made, and merge away or change a memory the plan names:
        // the plan is then made again, and only the summaries of what reads otherwise now)
        if (dreamerLandings(store) !== landed) {
          log.happened("the dreamer changed the store, so it is planned again");
          had = summaries;
          continue;
        }
        const smells = writePlan(store, plan, summaries, { reads: pieces, spots, runId, notMade });
        const { memories, entries, links, repeats } = plan;
        const { left } = filedAs;
        log.happened("a region was written", { memories, entries, links, repeats, notFiled: left, smells });
        break;
      }
      here.written = true;
      here.before = null;
      wrote.resolve();
    } catch (error) {
      isFiled.reject(error);
      wrote.reject(error);
      throw error;
    }
  };
}
