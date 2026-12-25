/**
 * What the curator hands back between views, as data (a `recall` is in `recall.ts`):
 *
 *   smallLook      nothing asked for it: what the thinker's state alone brings, to a small room
 *   cuedLook       what the words of a reply's cues bring, at the least depth
 *   memoryBeside   the memory the store keeps of a source, to stand beside it
 *
 * Each hands back memories at their levels and no more. A memory something in the thinker's context already gives as
 * fully is handed back all the same, after the rest: the drawer draws it as the pointer to it.
 */

import type { Memory, MemoryChunk } from "../shared/context/types.ts";
import { CUE_DEPTH, RECALL_DEPTH } from "../shared/recall-depth.ts";
import type { MemoryCame } from "../shared/tool-run.ts";
import { memoryOfSource } from "../store/rules.ts";
import type { Store } from "../store/store.ts";
import type { InView } from "./candidates.ts";
import { LEVELS } from "./in-view.ts";
import { RANK_DEFAULTS, towardsWords } from "./rank.ts";
import type { Asked } from "./roots.ts";
import { type Chosen, choose, grouped, type Reading, reading, type Shown } from "./view.ts";

/** The room a small look has, in tokens: about as much as the work it comes after (`SMALL_LOOK_EVERY`). A memory too
 * big for its share of it comes at its gist, but for one: a look always has a whole memory (`oneWholeOf`). */
const SMALL_LOOK_ROOM = 3000;

/** The most memories already in view that a look hands back (to be drawn as pointers): the first in its ranking. */
const LOOK_POINTERS = 6;

/** The share of the room that whole memories may take, in hundredths; the gists after them have the rest. */
const WHOLE_SHARE = 75;

type Counting = Readonly<{ count: (text: string) => number }>;

/** A look: the memories it brings (null: nothing to show); and for the run's record how each came, how many it gives
 * itself (`gave`), how many of those it found something in view already gave (`inView`: the sign of whether memory
 * is following the work), and how many of those it hands back to be drawn as pointers (`carried`). */
export type Look = Readonly<{
  memories: MemoryChunk[] | null;
  came: readonly MemoryCame[];
  gave: number;
  inView: number;
  carried: number;
}>;

// -- the looks -------------------------------------------------------------------------------------------------------

/**
 * A small look: one curation asked with the thinker's state alone, to a small room. Where everything it found is in
 * view already, it brings nothing.
 */
export function smallLook(db: Store, state: NonNullable<Asked["state"]>, inView: InView, o: Counting): Look {
  const asked: Asked = { starts: [], text: null, state };
  const chosen = choose(db, asked, inView, o);
  const { wholes, gists, inViewAlready } = broughtTo(chosen, inView, SMALL_LOOK_ROOM, false);
  // (one that is all memories in view already is handed back too: the thinker holds it, drawn once they have left)
  return lookOf(chosen, wholes, gists, inViewAlready, LOOK_POINTERS);
}

/**
 * The look a reply's cues bring: what a recall by their words brings at the least depth, its first memory whole
 * whatever its size. The thinker asked, so it is handed back even where every memory in it is in view already.
 */
export function cuedLook(db: Store, asked: Asked, inView: InView, o: Counting): Look {
  const chosen = choose(db, asked, inView, { ...o, settings: towardsWords(RANK_DEFAULTS) });
  const { wholes, gists, inViewAlready } = broughtTo(chosen, inView, RECALL_DEPTH[CUE_DEPTH], true);
  return lookOf(chosen, wholes, gists, inViewAlready, LOOK_POINTERS);
}

/** The memories of a look or a recall, in order: those whole, those at their gists, then of those in view already
 * the first `carry`. */
export function lookOf(
  chosen: Chosen,
  wholes: readonly string[],
  gists: readonly string[],
  inViewAlready: readonly string[],
  carry = Number.POSITIVE_INFINITY,
): Look {
  const carried = inViewAlready.slice(0, carry);
  const shown: Shown[] = [
    ...wholes.map((id) => ({ id, level: "whole" as const })),
    ...[...gists, ...carried].map((id) => ({ id, level: "gist" as const })),
  ];
  const memories = shown.length === 0 ? null : grouped(chosen.reads.db, shown, chosen.store);
  const level = new Map(shown.map((one) => [one.id, one.level]));
  return {
    memories,
    came: chosen.came.flatMap((one) => {
      const at = level.get(one.memory);
      return at === undefined ? [] : [{ ...one, level: at }];
    }),
    gave: wholes.length + gists.length,
    inView: inViewAlready.length,
    carried: carried.length,
  };
}

/**
 * What one curation brings to a room (a look's, and a recall by words'): the memories the view would show whole, in
 * its order, as many as fit their share of the room; then the rest at their gists in the room left, none of them one
 * the thinker's context already gives; and after them, those it does give (`inViewAlready`). `first`: where none of
 * them fits, the first of them comes whole all the same (a recall by words'); else the nearest of all that fits does.
 */
export function broughtTo(chosen: Chosen, inView: InView, room: number, first: boolean) {
  const { store } = chosen;
  const own = new Set(inView.ownRegions);
  const found = [
    ...new Set([
      ...chosen.placed.map((one) => one.id),
      ...chosen.inRecent,
      ...chosen.beside.map((one) => one.id),
      ...chosen.listed,
    ]),
  ].filter((id) => !own.has(id));
  const placedWhole = new Set(chosen.placed.flatMap((one) => (one.level === "whole" ? [one.id] : [])));
  const share = Math.floor((room * WHOLE_SHARE) / 100);
  const notWhole = found.filter((id) => !givenAt(inView, id, "whole"));
  const fitted = wholesFitted(
    notWhole.filter((id) => placedWhole.has(id)),
    share,
    store,
  );
  // (at least one whole memory, unless everything found is whole in view already)
  const wholes = fitted.ids.length > 0 && (first || fitted.used <= share) ? fitted : oneWholeOf(notWhole, share, store);
  const whole = new Set(wholes.ids);
  const gists = gistsFitted(
    found.filter((id) => !inView.given.has(id) && !whole.has(id)),
    Math.max(0, room - wholes.used),
    store,
  );
  const inViewAlready = gistsFitted(found, room, store).filter(
    (id) => !whole.has(id) && !gists.includes(id) && givenAt(inView, id, "gist"),
  );
  return { wholes: wholes.ids, gists, inViewAlready };
}

/** Whether something in the thinker's context gives a memory at `level` or fuller: the drawer will point at it. */
export function givenAt(inView: InView, id: string, level: "whole" | "gist"): boolean {
  const had = inView.given.get(id);
  return had !== undefined && LEVELS.indexOf(had) <= LEVELS.indexOf(level);
}

/** Those of `ranked` that come whole in `room`, and the room they take: each in turn where it fits what is left, one
 * too big for it left for its gist; where none fits, the first all the same. */
export function wholesFitted(ranked: readonly string[], room: number, store: Reading): { ids: string[]; used: number } {
  const ids: string[] = [];
  let used = 0;
  let first: { id: string; size: number } | null = null;
  for (const id of ranked) {
    if (used >= room) {
      break;
    }
    const size = store.sizeAt(id, "whole");
    first ??= { id, size };
    if (used + size <= room) {
      ids.push(id);
      used += size;
    }
  }
  return ids.length > 0 || first === null ? { ids, used } : { ids: [first.id], used: first.size };
}

/** One memory to come whole, and its size: the nearest that fits `room`, or where none does the nearest. None only where
 * there is none to choose. */
export function oneWholeOf(ranked: readonly string[], room: number, store: Reading): { ids: string[]; used: number } {
  const id = ranked.find((one) => store.sizeAt(one, "whole") <= room) ?? ranked[0];
  return id === undefined ? { ids: [], used: 0 } : { ids: [id], used: store.sizeAt(id, "whole") };
}

/** The first of `ranked` whose gists fit `room` together: at least one. One with no gist has nothing to show by it. */
export function gistsFitted(ranked: readonly string[], room: number, store: Reading): string[] {
  const out: string[] = [];
  let used = 0;
  for (const id of ranked.filter(store.hasGist)) {
    const size = store.sizeAt(id, "gist");
    if (out.length > 0 && used + size > room) {
      break;
    }
    out.push(id);
    used += size;
  }
  return out;
}

// -- beside a source -------------------------------------------------------------------------------------------------

/**
 * The memory the store keeps of a source, to stand beside it: whole (the drawer points at it where something in view
 * gives it already). Null: the store keeps none, it holds nothing to show, or it is the thinking's own.
 */
export function memoryBeside(db: Store, metAs: string, inView: InView, o: Counting): Memory | null {
  const memory = memoryOfSource(db, metAs);
  if (memory === null || inView.ownRegions.includes(memory)) {
    return null;
  }
  const store = reading(db, o.count);
  return store.of(memory) === null || store.holdsNothing(memory) ? null : store.at(memory, "whole");
}
