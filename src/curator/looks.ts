/**
 * What the curator hands back between views, as data (a `recall` is in `recall.ts`):
 *
 *   smallLook      nothing asked for it: what the thinker's state alone brings, to a small room
 *   cuedLook       what the words of a reply's cues bring, at the least depth
 *   memoryBeside   the memory the store keeps of a source, to stand beside it
 *
 * Each hands back memories at their levels and no more, with the experiences either side of any it gives whole, which take
 * none of its room (`eitherSide`). A memory something in the thinker's context already gives as fully is handed back all the
 * same, after the rest: the drawer draws it as the pointer to it.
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
import {
  cameOf,
  eitherSide,
  grouped,
  type Ranked,
  type Reading,
  rankedAndFitted,
  reading,
  type Shown,
  withSides,
} from "./view.ts";

/** The room a small look has, in tokens: about as much as the work it comes after (`SMALL_LOOK_EVERY`). A memory too
 * big for its share of it comes at its gist, but for one: a look always has a whole memory (`broughtTo`). */
const SMALL_LOOK_ROOM = 3000;

/** The most memories already in view that a look hands back (to be drawn as pointers): the first in its ranking. */
const LOOK_POINTERS = 6;

/** The share of the room that whole memories may take, in hundredths; the gists after them have the rest. */
const WHOLE_SHARE = 75;

/** How a look's memories are sized, and where the crowd feeds it, the crowd's places, the most stood on first (null or
 * left out: there is no crowd, and the look is found by its roots and the walk from them). */
type Counting = Readonly<{ count: (text: string) => number; crowd?: readonly string[] | null }>;

/** A look: the memories it brings (null: nothing to show); and for the run's record how each came, how many it gives
 * itself (`gave`), how many of those it found something in view already gave (`inView`: the sign of whether memory
 * is following the work), and how many of those it hands back to be drawn as pointers (`carried`). The experiences that
 * come with one it gives whole are in none of the three. */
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
 * view already, it brings nothing. Its memories are taken from the crowd as a view's are, and what it brings of them
 * is as much as its room holds.
 */
export function smallLook(db: Store, state: NonNullable<Asked["state"]>, inView: InView, o: Counting): Look {
  const asked: Asked = { starts: [], startsAlone: false, text: null, state };
  const ranked = rankedAndFitted(db, asked, inView, o);
  const brought = broughtTo(ranked, inView, SMALL_LOOK_ROOM, false);
  // (one that is all memories in view already is handed back too: the thinker holds it, drawn once they have left)
  return lookOf(ranked, inView, brought, LOOK_POINTERS);
}

/**
 * The look a reply's cues bring: what a recall by their words brings at the least depth, its first memory whole
 * whatever its size. The thinker asked, so it is handed back even where every memory in it is in view already. Its
 * memories are taken from the crowd as a view's are, once the crowd has been given the cues' words.
 */
export function cuedLook(db: Store, asked: Asked, inView: InView, o: Counting): Look {
  const ranked = rankedAndFitted(db, asked, inView, { ...o, settings: towardsWords(RANK_DEFAULTS) });
  const brought = broughtTo(ranked, inView, RECALL_DEPTH[CUE_DEPTH], true);
  return lookOf(ranked, inView, brought, LOOK_POINTERS);
}

/** The memories of a look or a recall, in order: those whole, those at their gists, then of those in view already
 * the first `carry`; and the experiences either side of those whole (one in view whole already is drawn as the pointer to
 * it, and is not counted against `carry`). */
export function lookOf(ranked: Ranked, inView: InView, brought: Brought, carry = Number.POSITIVE_INFINITY): Look {
  const gave: Shown[] = [
    ...brought.wholes.map((id) => ({ id, level: "whole" as const })),
    ...brought.gists.map((id) => ({ id, level: "gist" as const })),
  ];
  const beside = eitherSide(gave, inView, [], ranked.store);
  const carried = brought.inViewAlready.filter((id) => !beside.includes(id)).slice(0, carry);
  const shown = withSides([...gave, ...carried.map((id) => ({ id, level: "gist" as const }))], beside);
  return {
    memories: shown.length === 0 ? null : grouped(ranked.reads.db, shown, ranked.store),
    came: cameOf(ranked, shown, beside),
    gave: gave.length,
    inView: brought.inViewAlready.length,
    carried: carried.length,
  };
}

/** What a look brings of its own, each kind in the ranking's order: those whole, those at their gists, and those the
 * thinker's context gives already. */
type Brought = Readonly<{ wholes: readonly string[]; gists: readonly string[]; inViewAlready: readonly string[] }>;

/**
 * What one curation brings to a room (a look's, and a recall's): the memories the view would show whole, in its order,
 * as many as fit their share of the room; then the rest at their gists in the room left, none of them one the thinker's
 * context already gives; and after them, those it does give (`inViewAlready`). There is a whole memory whatever its size,
 * but where everything found is whole in view already: where none fits, the first (`first`: a recall by words') or else the
 * best of all that fits.
 *
 * `askedFor`: the memory a recall by id was asked for. It is the first of the wholes whatever its size, and everything else
 * has the room it leaves.
 */
export function broughtTo(
  ranked: Ranked,
  inView: InView,
  room: number,
  first: boolean,
  askedFor: string | null = null,
): Brought {
  const { placed, leftOut, inRecent, store } = ranked;
  const found = [...new Set([...placed.map((one) => one.id), ...inRecent, ...leftOut])].filter((id) => id !== askedFor);
  const left =
    askedFor === null || givenAt(inView, askedFor, "whole")
      ? room
      : Math.max(0, room - store.sizeAt(askedFor, "whole"));
  const atLeast = askedFor === null ? 1 : 0;

  const placedWhole = new Set(placed.flatMap((one) => (one.level === "whole" ? [one.id] : [])));
  const share = Math.floor((left * WHOLE_SHARE) / 100);
  const notWhole = found.filter((id) => !givenAt(inView, id, "whole"));
  const wouldBeWhole = notWhole.filter((id) => placedWhole.has(id));
  let wholes = wholesFitted(wouldBeWhole, share, store);
  if (wholes.length === 0 && atLeast > 0) {
    const one =
      (first ? wouldBeWhole[0] : undefined) ?? notWhole.find((id) => store.sizeAt(id, "whole") <= share) ?? notWhole[0];
    wholes = one === undefined ? [] : [one];
  }
  const whole = new Set(wholes);
  const used = wholes.reduce((sum, id) => sum + store.sizeAt(id, "whole"), 0);
  const gists = gistsFitted(
    found.filter((id) => !inView.given.has(id) && !whole.has(id)),
    Math.max(0, left - used),
    atLeast,
    store,
  );
  const inViewAlready = gistsFitted(found, left, atLeast, store).filter(
    (id) => !whole.has(id) && !gists.includes(id) && givenAt(inView, id, "gist"),
  );
  return { wholes: askedFor === null ? wholes : [askedFor, ...wholes], gists, inViewAlready };
}

/** Whether something in the thinker's context gives a memory at `level` or fuller: the drawer will point at it. */
function givenAt(inView: InView, id: string, level: "whole" | "gist"): boolean {
  const had = inView.given.get(id);
  return had !== undefined && LEVELS.indexOf(had) <= LEVELS.indexOf(level);
}

/** Those of `ranked` that come whole in `room`: each in turn where it fits what is left, one too big for it left for its
 * gist. */
function wholesFitted(ranked: readonly string[], room: number, store: Reading): string[] {
  let left = room;
  return ranked.filter((id) => {
    const size = store.sizeAt(id, "whole");
    if (size > left) {
      return false;
    }
    left -= size;
    return true;
  });
}

/** The first of `ranked` whose gists fit `room` together, and `atLeast` this many. One with no gist has nothing to show by
 * it. */
function gistsFitted(ranked: readonly string[], room: number, atLeast: number, store: Reading): string[] {
  const out: string[] = [];
  let used = 0;
  for (const id of ranked.filter(store.hasGist)) {
    used += store.sizeAt(id, "gist");
    if (out.length >= atLeast && used > room) {
      break;
    }
    out.push(id);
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
