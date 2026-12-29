/**
 * The crowd fed: the thinker's work since the crowd was last fed, a state every 64 tokens of it, each scored against
 * every memory and entry in the store and given to the crowd as one step (`crowd.ts`).
 *
 * A place is a memory or an entry, and a link any tie between two of them that a walk may follow. The store grows
 * and is tidied between one feeding and the next, so the places and links are read afresh each time and what the
 * crowd holds is carried over by each place's id: a place made since starts with nothing, one no longer in the store
 * is dropped, and a memory merged into another gives that one what it held.
 *
 * What is still in front of the thinker takes no part: its memories are set aside, and so are the entries learned in
 * it (`entriesInFront`), and what was read in it gives nothing a score (`readingsOf`).
 *
 * The crowd is fed in two ways. Between cuts, at a look or a view added with no cut, it is caught up: the steps
 * since it was last fed, on the store as it then stands, with what is then in front giving nothing a score. At a cut
 * the smell is worked out
 * (`Working`): its state at every place is made again over the whole stretch since the last cut, from where it
 * stood after that cut's working-out, on the store as it now stands with only what stays in front after this cut
 * set aside. So after a cut the smell everywhere is what feeding that stretch in one go at the cut gives, whatever
 * the looks between did: work that has just left the front, its memories, its entries and whatever else was read in
 * it, has the smell of every step of the stretch. What the catch-ups made of the smell is kept only until then. The
 * walkers, how tired each place is, the imprint and the words are not made again: they stay as the catch-ups left
 * them, and take their steps at the cut only for the work they have not had.
 */

import { goneFromStore } from "../store/rules.ts";
import type { Store } from "../store/store.ts";
import {
  type Crowd,
  type Graph,
  graphOf,
  newCrowd,
  putWords,
  SETTLE_STEPS,
  setAside,
  settle,
  smellStep,
  standing,
  step,
} from "./crowd.ts";
import { RANK_DEFAULTS } from "./rank.ts";
import { rows } from "./reads.ts";
import { entriesInFront, ON_THIS_THREAD, readingsOf, type Scoring, visibleMemories } from "./roots.ts";

/** A crowd as it is kept from one feeding to the next: its places by their ids, in its arrays' order. */
export type CrowdKept = Readonly<{ ids: readonly string[]; crowd: Crowd }>;

/** The thinker's state at each step of its work, in order, as one reader's model read them. */
export type StatesAlong = Readonly<{ model: string; states: readonly Float32Array[] }>;

/** The smell's own state in a crowd, with the places it is over: what a working-out starts from. */
export type SmellKept = Readonly<{ ids: readonly string[] }> & Pick<Crowd, "smellHolds" | "lately" | "fed" | "steps">;

/** The smell's state as a kept crowd holds it. The crowd is not changed once it is kept, so nothing is copied. */
export const smellOf = ({ ids, crowd: { smellHolds, lately, fed, steps } }: CrowdKept): SmellKept => ({
  ids,
  smellHolds,
  lately,
  fed,
  steps,
});

/** A working-out of the smell: `from`, its state as the last working-out left it (null: there has been none, and it
 * starts with nothing); and how many of the states given, the first ones, the walkers have taken their steps on
 * already (`walked`). The states are every step since `from`. */
export type Working = Readonly<{ from: SmellKept | null; walked: number }>;

/** What a feeding came to: the crowd after it, and the seconds its parts took. */
export type Fed = Readonly<{
  kept: CrowdKept;
  seconds: Readonly<{ places: number; readings: number; scoring: number; stepping: number }>;
}>;

/** The crowd after these steps (`kept` null: one begun here, with no past), `kept` itself left as it was. With no
 * step to take it is still brought over to the store's places as they are now, and to what is now in front. `inFront`:
 * the memories of the thinker's recent history and of the regions still in its context. `scoring`: how the states
 * are scored; each is begun while the one before is given to the crowd. `working`: the smell is worked out, and not
 * said: the crowd is caught up, every state a step of the walkers and the smell together from where both stand. */
export function crowdFed(
  db: Store,
  kept: CrowdKept | null,
  along: StatesAlong,
  inFront: ReadonlySet<string>,
  scoring: Scoring = ON_THIS_THREAD,
  working?: Working,
): Fed {
  const clock = stopwatch();
  const { ids, graph } = placesOf(db);
  const at = new Map(ids.map((id, place) => [id, place] as const));
  const crowd = kept === null ? newCrowd(graph) : carriedOver(kept, db, at, graph);
  if (working !== undefined) {
    // (the smell as the catch-ups left it gives way to the smell as the last working-out left it)
    const smell = smellCarried(working.from, db, at, graph);
    crowd.smellHolds = smell.smellHolds;
    crowd.lately = smell.lately;
    crowd.fed = smell.fed;
    crowd.steps = smell.steps;
  }
  const walked = working?.walked ?? 0;
  setAside(crowd, graph, asideOf(db, inFront, at));
  const places = clock();
  scoring.heed();
  const [first] = along.states;
  if (first === undefined) {
    return { kept: { ids, crowd }, seconds: { places, readings: 0, scoring: 0, stepping: 0 } };
  }

  const length = first.length;
  const held = readingsOf(
    db,
    visibleMemories(db),
    along.model,
    length,
    inFront,
    RANK_DEFAULTS.regionSmells,
    scoring.floats,
  );
  const readings = clock();
  scoring.heed();

  const scores = new Float32Array(ids.length);
  let scoringTook = 0;
  let stepping = 0;
  // (with no reading to score against, nothing has a smell, and the crowd still takes its steps)
  const scorer = held === null ? null : scoring.over(held);
  try {
    scorer?.begin(first);
    for (let k = 0; k < along.states.length; k++) {
      scoring.heed();
      const near = scorer?.finish();
      const next = along.states[k + 1];
      if (next !== undefined) {
        scorer?.begin(next);
      }
      scores.fill(Number.NaN);
      if (near !== undefined) {
        const { memories, entries } = near();
        for (const found of [memories, entries]) {
          for (const [id, one] of found) {
            const place = at.get(id);
            if (place !== undefined) {
              scores[place] = one;
            }
          }
        }
      }
      scoringTook += clock();
      if (k < walked) {
        smellStep(crowd, scores);
      } else {
        step(crowd, graph, scores);
      }
      stepping += clock();
    }
  } finally {
    scorer?.close();
  }
  return { kept: { ids, crowd }, seconds: { places, readings, scoring: scoringTook, stepping } };
}

/**
 * The crowd as it is read, for a view or a look: brought over to the store as it now stands, given the words it is
 * read with (`words`: each memory's nearness to what the thinker said it is doing, or to what a recall or a reply's
 * cues asked for; null: there are none), and then given its settling steps, so that it has moved on them, and on the
 * last of its work, before where it stands is taken. `kept` itself is left as it was. No work is fed here: how far
 * the crowd is fed is as before.
 */
export function crowdSettled(
  db: Store,
  kept: CrowdKept,
  words: ReadonlyMap<string, number> | null,
  inFront: ReadonlySet<string>,
): CrowdKept {
  const { ids, crowd, graph } = withWords(db, kept, words, inFront);
  settle(crowd, graph, SETTLE_STEPS);
  return { ids, crowd };
}

/**
 * The crowd given words and not read: brought over to the store as it now stands, with each memory's nearness to the
 * words put in. It is given no settling steps, so the words wait where they were put: the next steps the crowd takes,
 * of the thinker's work or of a settling, move on them with whatever else it is then given. `kept` itself is left as
 * it was.
 */
export function crowdWorded(
  db: Store,
  kept: CrowdKept,
  words: ReadonlyMap<string, number>,
  inFront: ReadonlySet<string>,
): CrowdKept {
  const { ids, crowd } = withWords(db, kept, words, inFront);
  return { ids, crowd };
}

/** A crowd brought over to the store as it now stands, what is in front of the thinker set aside, and the words put
 * in where there are any; with the places and links it then stands over. */
function withWords(
  db: Store,
  kept: CrowdKept,
  words: ReadonlyMap<string, number> | null,
  inFront: ReadonlySet<string>,
): CrowdKept & { graph: Graph } {
  const { ids, graph } = placesOf(db);
  const at = new Map(ids.map((id, place) => [id, place] as const));
  const crowd = carriedOver(kept, db, at, graph);
  setAside(crowd, graph, asideOf(db, inFront, at));
  if (words !== null) {
    const scores = new Float32Array(ids.length).fill(Number.NaN);
    for (const [id, near] of words) {
      const place = at.get(id);
      if (place !== undefined) {
        scores[place] = near;
      }
    }
    putWords(crowd, scores);
  }
  return { ids, crowd, graph };
}

/** The places set aside: the memories in front of the thinker, and the entries of that work. */
const asideOf = (db: Store, inFront: ReadonlySet<string>, at: ReadonlyMap<string, number>): number[] =>
  [...inFront, ...entriesInFront(db, inFront)].flatMap((id) => at.get(id) ?? []);

/** The places the crowd stands on at all, the most stood on first (of two stood on alike, the one that came first in
 * the store). */
export function mostStoodOn({ ids, crowd }: CrowdKept): string[] {
  const share = standing(crowd);
  return ids
    .map((id, place) => ({ id, share: share[place] ?? 0 }))
    .filter((one) => one.share > 0)
    .toSorted((a, b) => b.share - a.share)
    .map((one) => one.id);
}

/** Every memory and entry in the store, and the ties between them a walk may follow, as the crowd's places and graph. */
function placesOf(db: Store): { ids: string[]; graph: Graph } {
  const ids = [
    ...rows<{ id: string }>(db, "SELECT id FROM memories ORDER BY rowid"),
    ...rows<{ id: string }>(db, "SELECT id FROM entries ORDER BY rowid"),
  ].map((row) => row.id);
  const at = new Map(ids.map((id, place) => [id, place] as const));
  const links = rows<{ a: string; b: string }>(
    db,
    "SELECT from_id AS a, to_id AS b FROM links WHERE walkable = 1 AND forgetting IS NULL",
  ).flatMap(({ a, b }): [number, number][] => {
    const from = at.get(a);
    const to = at.get(b);
    return from === undefined || to === undefined || from === to ? [] : [[from, to]];
  });
  return { ids, graph: graphOf(ids.length, links) };
}

const higher = (to: Float32Array | Float64Array, i: number, one: number): void => {
  to[i] = Math.max(to[i] ?? 0, one);
};

/** Where each place a crowd was kept over is among the places now: its number then, its number now, and whether it
 * is still itself (a memory merged into another since is now that one). A place no longer in the store has none. */
function movedTo(ids: readonly string[], db: Store, at: ReadonlyMap<string, number>): [number, number, boolean][] {
  return ids.flatMap((id, from): [number, number, boolean][] => {
    const gone = at.has(id) ? null : goneFromStore(db, id);
    const to = at.get(gone === null || gone === "deleted" ? id : gone.mergedInto);
    return to === undefined ? [] : [[from, to, gone === null]];
  });
}

/** A crowd over the store's places as they are now, holding what `kept` held, place by place. Where two places have
 * become one, their walkers are added and each fading level is the higher of the two. */
function carriedOver(kept: CrowdKept, db: Store, at: ReadonlyMap<string, number>, graph: Graph): Crowd {
  const old = kept.crowd;
  const crowd = newCrowd(graph);
  const n = graph.places;
  const holds = old.places === 0 ? 0 : old.presenceHolds.length / old.places;
  const moved = movedTo(kept.ids, db, at);
  crowd.walkers.fill(0);
  for (const [from, to] of moved) {
    crowd.walkers[to] = (crowd.walkers[to] ?? 0) + (old.total > 0 ? (old.walkers[from] ?? 0) / old.total : 0);
    higher(crowd.tired, to, old.tired[from] ?? 0);
    higher(crowd.trail, to, old.trail[from] ?? 0);
    higher(crowd.wordsLeft, to, old.wordsLeft[from] ?? 0);
    higher(crowd.wordsGrown, to, old.wordsGrown[from] ?? 0);
    for (let q = 0; q < holds; q++) {
      higher(crowd.presenceHolds, q * n + to, old.presenceHolds[q * old.places + from] ?? 0);
    }
  }
  smellInto(crowd, smellOf(kept), moved);
  crowd.total = crowd.walkers.reduce((sum, one) => sum + one, 0);
  // (a crowd made with no words in it was told it has none: say so again where some were carried in)
  crowd.work.worded = crowd.wordsLeft.some((one) => one !== 0) || crowd.wordsGrown.some((one) => one !== 0);
  return crowd;
}

/** A crowd with no smell yet (`newCrowd`) given the smell a crowd was kept with, place by place as they have moved:
 * each level of the long tail the higher of the two where two places have become one; its smell of late and what it
 * was last fed its own, a place that stands for another keeping its own. */
function smellInto(crowd: Crowd, old: SmellKept, moved: readonly (readonly [number, number, boolean])[]): void {
  const n = crowd.places;
  const places = old.ids.length;
  const holds = places === 0 ? 0 : old.smellHolds.length / places;
  const linger = places === 0 ? 0 : old.lately.length / places;
  crowd.fed = old.fed === null ? null : new Float32Array(n).fill(Number.NaN);
  crowd.steps = old.steps;
  for (const [from, to, itself] of moved) {
    for (let q = 0; q < holds; q++) {
      higher(crowd.smellHolds, q * n + to, old.smellHolds[q * places + from] ?? 0);
    }
    if (itself) {
      for (let q = 0; q < linger; q++) {
        crowd.lately[q * n + to] = old.lately[q * places + from] ?? Number.NaN;
      }
      if (crowd.fed !== null && old.fed !== null) {
        crowd.fed[to] = old.fed[from] ?? Number.NaN;
      }
    }
  }
}

/** The smell a working-out starts from, over the store's places as they are now (`kept` null: none yet, nothing). */
function smellCarried(kept: SmellKept | null, db: Store, at: ReadonlyMap<string, number>, graph: Graph): Crowd {
  const crowd = newCrowd(graph);
  if (kept !== null) {
    smellInto(crowd, kept, movedTo(kept.ids, db, at));
  }
  return crowd;
}

/** A clock that gives the seconds since it was last asked. */
function stopwatch(): () => number {
  let last = performance.now();
  return () => {
    const now = performance.now();
    const seconds = (now - last) / 1000;
    last = now;
    return seconds;
  };
}
