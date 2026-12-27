/**
 * The walk: threads that go out from a look's roots along the store's links, and the memories they find.
 *
 * Each root sends out `THREADS`. A thread sees every link it may cross from where it stands, to memories, entries and
 * groupings alike, but to nothing it has been to; follows one; and stands there. No two go down one link from a place until
 * every link there has been taken. Among those left it takes one by chance, leaning strongly to what scores best, and to
 * memories. A memory no thread had come to counts as found, and it is walked on from like anything else. A thread stops
 * when it has found `FIND` memories or followed `FOLLOW` links, or has nowhere left to go; at a dead end it first goes back
 * along its own way to the last place with somewhere new.
 *
 * The threads take turns, a link each, so that the first root does not take everything near. The chance is drawn from a
 * seed of the checkpoint, so a checkpoint made again draws the same.
 */

import { mayCross } from "./crossing.ts";
import type { LinkAt, Reads, Thing } from "./reads.ts";

const THREADS = 5;
const FIND = 5;
const FOLLOW = 60;
/** How strongly a thread leans to the better: a link's weight is `e` to this many times how far its score is below the
 * best there. (At 16 the best is taken two times in three, one within 0.1 of it nine times in ten.) */
const LEAN = 16;
/** How much likelier a link is for leading to a memory. */
const TO_A_MEMORY = 2;

/** How a memory was come to: from which root, how many memories away along the thread's way (0: it is the root), and the
 * links followed, in order. Where several threads came to it, by the one that came the fewest memories away. */
export type Way = Readonly<{ root: Thing; steps: number; via: readonly string[] }>;

/** A thread under way: `way`, the places from its root to where it stands, each with how many memories away it is and the
 * links that lead to it; `been`, everything it has been to; `followed`, how many links it has followed; `found`, how many
 * memories it was the first to come to. */
type Going = {
  readonly root: Thing;
  readonly way: Readonly<{ id: string; steps: number; via: readonly string[] }>[];
  readonly been: Set<string>;
  followed: number;
  found: number;
};

/**
 * The walk from `roots`: each memory it found, and the roots that are memories, with how each was come to.
 * `score`: every memory's and entry's, by its id. `mayFind`: whether a memory is one to be found (any other is walked
 * through, as an entry is).
 */
export function walk(
  reads: Reads,
  roots: readonly Thing[],
  score: (id: string) => number,
  mayFind: (memory: string) => boolean,
  seed: number,
): ReadonlyMap<string, Way> {
  const random = seeded(seed);
  const linksOf = linksFrom(reads);
  const found = new Map<string, Way>(
    roots.flatMap((root) => (root.is === "memory" ? [[root.id, { root, steps: 0, via: [] }] as const] : [])),
  );
  /** how many threads have gone down each link from each place */
  const taken = new Map<string, number>();
  const gone = (from: string, to: string): number => taken.get(`${from} ${to}`) ?? 0;

  /** what a thread that has been to `been` finds at the other end of a link: for a grouping, the best of what it leads on
   * to, through other groupings too, or it would score as high as the place the thread has just left */
  const scoreOver = (link: LinkAt, been: ReadonlySet<string>): number => {
    if (!link.grouping) {
      return score(link.other.id);
    }
    const through = new Set([link.other.id]);
    let best = -1;
    for (const grouping of through) {
      for (const { other, grouping: another } of linksOf(grouping)) {
        if (been.has(other.id)) {
          continue;
        }
        if (another) {
          through.add(other.id);
        } else {
          best = Math.max(best, score(other.id));
        }
      }
    }
    return best;
  };

  const threads = Array.from({ length: THREADS }, () => roots)
    .flat()
    .map(
      (root): Going => ({
        root,
        way: [{ id: root.id, steps: 0, via: [] }],
        been: new Set([root.id]),
        followed: 0,
        found: 0,
      }),
    );

  /** one link further; false: the thread has stopped */
  const goOn = (thread: Going): boolean => {
    const { root, way, been } = thread;
    let at = way.at(-1);
    let open: LinkAt[] = [];
    while (at !== undefined) {
      open = linksOf(at.id).filter((link) => !been.has(link.other.id));
      if (open.length > 0) {
        break;
      }
      way.pop();
      at = way.at(-1);
    }
    if (at === undefined) {
      return false;
    }
    const { id: from, steps, via } = at;
    const fewest = open.reduce((least, link) => Math.min(least, gone(from, link.other.id)), Number.POSITIVE_INFINITY);
    const choices = open
      .filter((link) => gone(from, link.other.id) === fewest)
      .map((link) => ({ link, score: scoreOver(link, been) }));
    const best = choices.reduce((most, one) => Math.max(most, one.score), Number.NEGATIVE_INFINITY);
    const link = byChance(
      random,
      choices.map((one) => ({
        one: one.link,
        weight: Math.exp(LEAN * (one.score - best)) * (isMemory(one.link) ? TO_A_MEMORY : 1),
      })),
    );
    if (link === undefined) {
      return false;
    }

    const to = link.other.id;
    const there = { id: to, steps: steps + (isMemory(link) ? 1 : 0), via: [...via, link.link] };
    taken.set(`${from} ${to}`, gone(from, to) + 1);
    been.add(to);
    way.push(there);
    thread.followed += 1;
    if (isMemory(link) && mayFind(to)) {
      const had = found.get(to);
      if (had === undefined) {
        thread.found += 1;
      }
      if (had === undefined || there.steps < had.steps) {
        found.set(to, { root, steps: there.steps, via: there.via });
      }
    }
    return thread.found < FIND && thread.followed < FOLLOW;
  };

  let going = threads;
  while (going.length > 0) {
    going = going.filter(goOn);
  }
  return found;
}

const isMemory = (link: LinkAt): boolean => link.other.is === "memory" && !link.grouping;

/** The links a walk may cross from a thing, one to each thing they lead to. */
function linksFrom(reads: Reads): (id: string) => readonly LinkAt[] {
  const known = new Map<string, readonly LinkAt[]>();
  return (id) => {
    const had = known.get(id);
    if (had !== undefined) {
      return had;
    }
    const once = new Map<string, LinkAt>();
    for (const link of reads.linksAt(id).filter(mayCross)) {
      if (!once.has(link.other.id)) {
        once.set(link.other.id, link);
      }
    }
    const links = [...once.values()];
    known.set(id, links);
    return links;
  };
}

/** One of these by chance, each as likely as its weight (none: there are none). */
function byChance<T>(random: () => number, choices: readonly Readonly<{ one: T; weight: number }>[]): T | undefined {
  let left = random() * choices.reduce((sum, { weight }) => sum + weight, 0);
  const taken = choices.find(({ weight }) => {
    left -= weight;
    return left < 0;
  });
  return (taken ?? choices.at(-1))?.one;
}

/** The seed a checkpoint draws with: its block's number. */
export const seedOf = (block: number): number => mix("walks", block, 1);

export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

export function mix(...parts: readonly (string | number)[]): number {
  let hash = 0x811c9dc5;
  for (const char of parts.join("\u0000")) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  }
  return hash;
}

/** Every memory a step from this one: at the other end of a link of its own, or of one of its entries', or holding an
 * entry that is; a grouping on the way costs nothing (what the dreamer is shown around a memory). */
export function oneStepOut(reads: Reads, memory: string): string[] {
  const linksOf = linksFrom(reads);
  const out = new Set<string>();
  const been = new Set<string>([memory]);
  let from: string[] = [memory];
  for (let links = 0; links < 2; links += 1) {
    const next: Thing[] = [];
    // (a grouping met is gone on from in the same round)
    for (const id of from) {
      for (const { other, grouping } of linksOf(id)) {
        if (been.has(other.id)) {
          continue;
        }
        been.add(other.id);
        if (grouping) {
          from.push(other.id);
        } else {
          next.push(other);
        }
      }
    }
    for (const { is, id } of next) {
      for (const holder of is === "entry"
        ? reads.holdersOf(id).map((held) => held.id)
        : reads.visible(id)
          ? [id]
          : []) {
        out.add(holder);
      }
    }
    from = next.flatMap(({ is, id }) => (is === "entry" ? [id] : []));
  }
  out.delete(memory);
  return [...out];
}
