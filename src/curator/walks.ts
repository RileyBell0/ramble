/**
 * The walks: from the memories the root lists name first, out along the store's links, to memories.
 *
 * A step ends on a memory the walk has not reached yet; links, entries and groupings are only the way there. From an
 * entry or a grouping the way goes to the nearest such memory linked to it, and where there is none, a link further,
 * up to `LINKS_A_STEP`. A line of steps never comes back on itself, but two lines may share part of their way.
 *
 * How near a memory is is the score it is given (`Score`: the ranking's own), counted for less where a link is one of
 * many of its kind at either end. Each walk takes the nearest few and some by chance at each of its layers
 * (`SCHEDULE`), in two passes: one to what was written later, one to everything else. The chance is drawn from a seed
 * of the checkpoint, so a checkpoint made again draws the same.
 *
 * `learned in` and `cites` are crossed only the way they point (`crossing.ts`). Where the way goes through one side of
 * a change, the other side's memory comes too.
 */

import { SMELLS, type SmellSettings } from "../shared/state-readings.ts";
import { mayCross } from "./crossing.ts";
import { CHANGE_KINDS, type LinkAt, type Reads } from "./reads.ts";
import { FAR_LIST, GIVEN, NEAR_LIST, type RootEntry } from "./roots.ts";

/** A memory or an entry: "memory <id>" or "line <id>". */
export type Key = string;
const memoryKey = (id: string): Key => `memory ${id}`;
export const isLine = (key: Key): boolean => key.startsWith("line ");
export const idOf = (key: Key): string => key.slice(key.indexOf(" ") + 1);
const keyAt = ({ other }: LinkAt): Key => (other.is === "entry" ? `line ${other.id}` : memoryKey(other.id));

/** How near each memory is, by its id; one with none is as far as can be. */
export type Score = ReadonlyMap<string, number>;

/** The lists walked from, in order. */
const LOOKS = [GIVEN, "meaning.holds", "meaning.helps", "meaning.whole", NEAR_LIST, FAR_LIST];
/** How many starts of each list; the state's near and far lists as `SmellSettings.priority` says, and of those it is
 * given to start from, all. */
const STARTS_PER_LOOK = 3;

/** Each pass's layers: how many it takes by nearness, how many by chance: wide, so that many more memories are
 * brought than are shown. */
const SCHEDULE = [
  { nearest: 4, chance: 3 },
  { nearest: 3, chance: 2 },
  { nearest: 2, chance: 1 },
] as const;
/** At most this many links to a step: a way that has met no new memory by then is given up. */
const LINKS_A_STEP = 4;
const NEARNESS_FLOOR = 0.01;
const DAMPING_POWER = 0.5;

const PASSES = ["later", "beside"] as const;
type Pass = (typeof PASSES)[number];

/** Why a memory was brought: by a walk from which list and start, in which pass, how many steps out (0: the start
 * itself), and the links crossed to it, in order. */
export type Why = Readonly<{ look: string; start: Key; pass: Pass | null; steps: number; via: readonly string[] }>;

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

/** One of `pool` by chance, each as likely as its weight. */
function byChance<T>(random: () => number, pool: readonly T[], weight: (one: T) => number): T | null {
  const total = pool.reduce((sum, one) => sum + weight(one), 0);
  let left = random() * total;
  for (const one of pool) {
    left -= weight(one);
    if (left < 0) {
      return one;
    }
  }
  return pool.at(-1) ?? null;
}

// -- one walk ---------------------------------------------------------------------------------------------------------

/** Where a walk has come to: a memory (or the start), and how it came there. */
type Reached = Readonly<{
  key: Key;
  steps: number;
  /** the links crossed from the start, in order */
  via: readonly string[];
  /** everything its line has been through, itself too */
  line: ReadonlySet<Key>;
}>;

/** The links a walk may cross from a thing. */
const linksFrom = (reads: Reads, key: Key): LinkAt[] => reads.linksAt(idOf(key)).filter(mayCross);
/** The same, each with how much it counts: less for being one of many of its kind, at either end. */
type Out = Readonly<{ at: LinkAt; counts: number }>;
function linksOut(reads: Reads, key: Key): Out[] {
  const links = linksFrom(reads, key);
  const ofKind = new Map<string, number>();
  for (const { kind } of links) {
    ofKind.set(kind, (ofKind.get(kind) ?? 0) + 1);
  }
  return links.map((at) => ({
    at,
    counts: (1 / ((ofKind.get(at.kind) ?? 1) * Math.max(reads.kindCount(at.other.id, at.kind), 1))) ** DAMPING_POWER,
  }));
}
const isMemory = (at: LinkAt): boolean => at.other.is === "memory" && !at.grouping;

/** One pass of a walk from `start`: the memories it reaches, in the order it reaches them. */
function walk(reads: Reads, score: Score, start: Key, pass: Pass, seed: number): Reached[] {
  const random = seeded(mix(seed, `memory ${reads.writtenOf(start)}`, pass));
  const reached = new Map<Key, Reached>();
  const isNew = (key: Key): boolean => key !== start && !reached.has(key);

  const times = timesOf(reads);
  const begun = times(start);
  /** whether going from `from` to `to` belongs to this pass: against the start where that is a region, else against
   * where the step stands */
  const inPass = (from: Key, to: Key): boolean => {
    const than = begun?.region != null ? begun : times(from);
    const then = times(to);
    const later =
      than !== null && then !== null && !(then.region !== null && then.region === than.region) && then.at > than.at;
    return (later ? "later" : "beside") === pass;
  };

  /** where a link leads: the nearest new memory, how near, and the links and things on the way */
  type Way = Readonly<{ to: Key; near: number; via: readonly string[]; through: readonly Key[] }>;
  const outOf = new Map<Key, Out[]>();
  const wayOver = ({ at, counts }: Out, by: Reached, been: ReadonlySet<Key>, left: number): Way | null => {
    const to = keyAt(at);
    if (been.has(to)) {
      return null;
    }
    if (isMemory(at)) {
      return isNew(to) && reads.visible(at.other.id) && inPass(by.key, to)
        ? { to, near: Math.max(score.get(at.other.id) ?? 0, NEARNESS_FLOOR) * counts, via: [at.link], through: [] }
        : null;
    }
    if (left <= 1) {
      return null;
    }
    const onward = outOf.get(to) ?? linksOut(reads, to);
    outOf.set(to, onward);
    const beenTo = new Set([...been, to]);
    const nearestOver = (some: readonly Out[]): Way | null =>
      some.reduce<Way | null>((best, one) => {
        const way = wayOver(one, by, beenTo, left - 1);
        return way !== null && (best === null || way.near > best.near) ? way : best;
      }, null);
    const on =
      nearestOver(onward.filter((one) => isMemory(one.at))) ?? nearestOver(onward.filter((one) => !isMemory(one.at)));
    return on === null
      ? null
      : { to: on.to, near: on.near * counts, via: [at.link, ...on.via], through: [to, ...on.through] };
  };
  /** every way on over these links, each from where a line has come to, the nearest first */
  type From = Readonly<{ by: Reached; link: Out }>;
  const waysOver = (from: readonly From[]): (Way & From)[] =>
    from.flatMap(({ by, link }) => {
      const way = wayOver(link, by, by.line, LINKS_A_STEP);
      return way === null ? [] : [{ ...way, by, link }];
    });
  const nearestFirst = <T extends Way>(ways: T[]): T[] => ways.toSorted((a, b) => b.near - a.near);

  let standing: Reached[] = [{ key: start, steps: 0, via: [], line: new Set([start]) }];
  for (const { nearest, chance } of SCHEDULE) {
    const came: Reached[] = [];
    let ways = nearestFirst(waysOver(standing.flatMap((by) => linksOut(reads, by.key).map((link) => ({ by, link })))));
    for (let n = 0; n < nearest + chance; n += 1) {
      // (where the memory a way led to has been reached since, it leads to another now)
      if (ways.some((one) => !isNew(one.to))) {
        ways = nearestFirst(ways.flatMap((one) => (isNew(one.to) ? [one] : waysOver([one]))));
      }
      const way = n < nearest ? ways[0] : byChance(random, ways, (one) => one.near);
      if (way === undefined || way === null) {
        break;
      }
      const { by } = way;
      const reach = (key: Key, via: readonly string[], through: readonly Key[]): Reached => {
        const one = {
          key,
          steps: by.steps + 1,
          via: [...by.via, ...via],
          line: new Set([...by.line, ...through, key]),
        };
        reached.set(key, one);
        return one;
      };
      came.push(reach(way.to, way.via, way.through));
      way.through.forEach((through, k) => {
        for (const change of changesAt(reads, through)) {
          for (const holder of holdersOf(reads, keyAt(change)).filter(isNew)) {
            reach(holder, [...way.via.slice(0, k + 1), change.link], [...way.through.slice(0, k + 1), keyAt(change)]);
          }
        }
      });
    }
    standing = came;
  }
  return [...reached.values()];
}

/** An entry's links to the other side of a change. */
const changesAt = (reads: Reads, key: Key): LinkAt[] =>
  isLine(key) ? reads.linksAt(idOf(key)).filter((at) => CHANGE_KINDS.includes(at.kind) && !at.grouping) : [];

/** The memories a thing is brought as: a memory itself, an entry each memory it resides in. */
const holdersOf = (reads: Reads, key: Key): Key[] =>
  isLine(key) ? reads.holdersOf(idOf(key)).map((held) => memoryKey(held.id)) : reads.visible(idOf(key)) ? [key] : [];

/** When each thing was written, and in which region: an entry's (else when it was learned), a memory when it was
 * made. */
function timesOf(reads: Reads): (key: Key) => Readonly<{ region: string | null; at: number }> | null {
  const known = new Map<Key, Readonly<{ region: string | null; at: number }> | null>();
  return (key) => {
    const had = known.get(key);
    if (had !== undefined) {
      return had;
    }
    const id = idOf(key);
    const time = (isLine(key) ? reads.lineFacts([id]) : reads.memoryFacts([id])).get(id) ?? null;
    known.set(key, time);
    return time;
  };
}

// -- every walk -------------------------------------------------------------------------------------------------------

/** How many starts a list gives: the state's near list more than its far one, what is near
 * mattering most; the memories it was given to start from, all of them; every other `STARTS_PER_LOOK`. */
const startsFor = (look: string, { priority }: SmellSettings): number =>
  look === GIVEN
    ? Number.POSITIVE_INFINITY
    : look === NEAR_LIST
      ? priority.nearStarts
      : look === FAR_LIST
        ? priority.farStarts
        : STARTS_PER_LOOK;

/**
 * The memories every walk from the lists brought, each with why, the starts first. What only the state's far list
 * brought is kept to `priority.farShare` of what its near list brought, the first brought first (none brought by the
 * near list: all of it).
 */
export function runWalks(
  reads: Reads,
  lists: ReadonlyMap<string, readonly RootEntry[]>,
  score: Score,
  seed: number,
  s: SmellSettings = SMELLS,
): Map<string, Why[]> {
  const starts = LOOKS.flatMap((look) =>
    (lists.get(look) ?? []).slice(0, startsFor(look, s)).map((one) => ({ look, start: memoryKey(one.id) })),
  );
  const brought = new Map<string, Why[]>();
  const bring = (key: Key, why: Why): void => {
    brought.set(idOf(key), [...(brought.get(idOf(key)) ?? []), why]);
  };
  for (const { look, start } of starts) {
    for (const holder of holdersOf(reads, start)) {
      bring(holder, { look, start, pass: null, steps: 0, via: [] });
    }
  }
  // (a start two lists name is walked from once, and brings what it does for both)
  const walked = new Map<Key, readonly Readonly<{ pass: Pass; reached: readonly Reached[] }>[]>();
  for (const { look, start } of starts) {
    const passes =
      walked.get(start) ?? PASSES.map((pass) => ({ pass, reached: walk(reads, score, start, pass, seed) }));
    walked.set(start, passes);
    for (const { pass, reached } of passes) {
      for (const { key, steps, via } of reached) {
        bring(key, { look, start, pass, steps, via });
      }
    }
  }

  const near = [...brought.values()].filter((why) => why.some((one) => one.look === NEAR_LIST)).length;
  if (near === 0) {
    return brought;
  }
  let room = Math.round(s.priority.farShare * near);
  return new Map([...brought].filter(([, why]) => why.some((one) => one.look !== FAR_LIST) || room-- > 0));
}

/** Every memory a step from this one: at the other end of a link of its own, or of one of its entries', or holding an
 * entry that is; a grouping on the way costs nothing (a recall by id's layer). */
export function oneStepOut(reads: Reads, start: Key): string[] {
  const out = new Set<string>();
  const been = new Set<Key>([start]);
  let from: Key[] = [...been];
  for (let links = 0; links < 2; links += 1) {
    const next: Key[] = [];
    // (a grouping met is gone on from in the same round)
    for (const key of from) {
      for (const at of linksFrom(reads, key)) {
        const to = keyAt(at);
        if (been.has(to)) {
          continue;
        }
        been.add(to);
        if (at.grouping) {
          from.push(to);
        } else {
          next.push(to);
        }
      }
    }
    for (const key of next) {
      for (const holder of holdersOf(reads, key)) {
        out.add(idOf(holder));
      }
    }
    from = next.filter(isLine);
  }
  out.delete(idOf(start));
  return [...out];
}

/** Whether a walk started at it: a root. */
export const isRoot = (why: readonly Why[]): boolean => why.some((one) => one.steps === 0);

/** The fewest steps from a walk's start (null: no walk brought it). */
export const fewestSteps = (why: readonly Why[]): number | null =>
  why.length === 0 ? null : Math.min(...why.map((one) => one.steps));
