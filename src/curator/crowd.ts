/**
 * The crowd: walkers standing on the store's memories and entries, moved a little at every step of the thinker's work
 * by how much each place smells of where the thinker is. Where the crowd stands is what comes to mind, and because it
 * is moved and never placed afresh, where it stands at one moment was reached from where it stood the moment before.
 *
 * A place is a memory or an entry, known here only by its number; a link joins two places and is walked either way.
 * At each step the caller gives one score a place (how much it smells of the thinker's state then; NaN: it has no
 * smell), and the crowd takes `TICKS` ticks. In a tick every place draws walkers by its appeal, a share of each
 * place's walkers leaves along its links towards the more appealing, and at each place walkers breed or die by how
 * well it feeds them; then the whole is brought back to one crowd of the same size.
 *
 * What feeds a place is its smell, lingering over the last steps (`BELL`), and two things that fade and never quite
 * go, each by the same procedure (`held`): the long tail, the level its smell last stood at, and the imprint, the
 * level the crowd's own presence there last stood at. While a thing is still there its level is the present one; when
 * it stops, the level sinks fast and then ever slower.
 *
 * Words feed it too, as a layer of their own beside the smell (`putWords`): when the thinker says something that is
 * set against the memories, each memory's nearness to it goes in at its place and from there rises and falls as a
 * bell, to nothing. A walker sees the smell's food and the words' together. The smell and its tail are worked out
 * without the words, and so is the imprint's guard: a place is marked by the share of what feeds it that is its
 * smell. But the mark is of how full a place is, and words fill places, so where words move the crowd the imprint
 * records that the crowd stood there. Before the crowd is read it can be given steps with no new work (`settle`), to
 * move on what it has just been given.
 *
 * Nothing here knows the store or the thinker. Places that take no part for now (what is still in front of the
 * thinker, its memories and its entries) are set aside with `setAside`: no walker stands on them, goes to them or passes through them, they take
 * no words, and no smell spreads from them along their links.
 *
 * The smell's own state (the scores of the last steps, the holds of its long tail, what each place was last fed, the
 * count of steps) is moved by the scores alone: nothing of the walkers, the imprint or the words goes into it. So
 * it can be moved on without the walkers (`smellStep`), and worked out again from where it stood earlier, over the
 * same scores, to the same numbers.
 */

/** Ticks the crowd takes for each step of the thinker's work. */
const TICKS = 20;
/** Within a step, the food is moved on towards the step's own at every so many ticks, so it glides and does not jump. */
const FEED_EVERY = 5;
/** How long a smell lingers: a step's score feeds most about this many steps later and is spent by four times it. */
const BELL = 3;
/** Where in its lingering a smell is at its strongest, as a multiple of the lingering's own measure. */
const RISE = 1;
/** How sharply walkers choose between places by their appeal. */
const PULL = 3;
/** How much of a place's appeal is the smell that has spread to it from places near it. */
const SCENT = 0.5;
/** What is left of a smell each link it spreads over. */
const THIN = 0.5;
/** How many links a smell spreads over. */
const REACH = 3;
/** How much walkers are drawn to where walkers already are, up to a place being full. */
const HERD = 0.3;
/** How much a place's fullness turns walkers away from it. */
const CROWDING = 0.05;
/** How much a place that has long been stood on puts walkers off, in appeal and in breeding. */
const TIRE = 0.1;
/** How fast a place tires while it is full, and how fast it recovers, each tick. */
const GAIN = 1e-4;
const RECOVER = 4e-5;
/** A place holding one part in this many of the crowd is half full. */
const SLOTS = 500;
/** The most of a place's walkers that leave it in a tick, when everything near it is far more appealing. */
const MOVE = 0.1;
/** How fast walkers breed where they are fed and die where they are not. */
const BREED = 0.1;
/** How much a place's fullness holds its breeding down. */
const CAP = 0.3;
/** The least share of the crowd a place taking part keeps, so that a place new to the smell has walkers to breed from. */
const SPORE = 1e-9;
/** How many holds a level is kept as, each sinking ten times slower than the one before. */
const HOLDS = 7;
/** The steps in which the fastest hold of a smell's level sinks to half. */
const HALF = 47;
/** How the holds are weighed into one level: each slower hold counts this power of ten less. */
const HOLD_POWER = 0.3;
/** How much of a smell's held level counts as food: at 1 the level carries on from where the smell stopped. */
const TAIL = 1;
/** How much of the crowd's held presence counts as food, and how fast its fastest hold sinks each tick. */
const IMPRINT = 1;
const LAY = 0.00074;
/** How strongly words feed: at the top of its bell a memory's nearness to what was said counts this much of itself as
 * food, beside the smell's. A shove and not a second smell: the state the smell is read from holds meaning already. */
const WORDS = 0.25;
/** How many steps after words are put in their bell is at its top; it is spent by about ten times this. */
const WORDS_TOP = 30;
/** How many steps with no new work the crowd is given before it is read (`settle`). */
export const SETTLE_STEPS = 30;
/** Below this the words left at a place are nothing. */
const WORDS_GONE = 1e-6;

/** The steps a smell lingers over, and the weight of a score that many steps old (none for the step's own). */
const LINGER = Math.ceil(4 * BELL) + 1;
const LINGER_WEIGHTS = Array.from({ length: LINGER }, (_, old) => {
  if (old === 0) {
    return 0;
  }
  const sigma = 1.1 * Math.sqrt(BELL / 10);
  const mu = Math.log(RISE) + sigma * sigma;
  return Math.exp(-((Math.log(old) - mu) ** 2) / (2 * sigma * sigma)) / old;
});

/** What each hold keeps of itself from one time to the next, and its part in the level. */
const SMELL_KEEPS = Array.from({ length: HOLDS }, (_, q) => 2 ** (-1 / (HALF * 10 ** q)));
const PRESENCE_KEEPS = Array.from({ length: HOLDS }, (_, q) => 1 - LAY * 10 ** -q);
const HOLD_PARTS = (() => {
  const raw = Array.from({ length: HOLDS }, (_, q) => 10 ** (-q * HOLD_POWER));
  const all = raw.reduce((sum, one) => sum + one, 0);
  return raw.map((one) => one / all);
})();

/** What the words at a place keep of themselves from one step to the next, and what turns their running sum into the
 * bell's level: put in as `s`, they stand at `s` times (steps / `WORDS_TOP`) times e to the (1 - steps / `WORDS_TOP`),
 * which is nothing at first, `s` at `WORDS_TOP` steps, and falls away after. */
const WORDS_KEEP = Math.exp(-1 / WORDS_TOP);
const WORDS_LEVEL = Math.E / WORDS_TOP;

/** The links as each place's neighbours: those of place `i` are `to[from[i]]` up to `to[from[i + 1]]`. */
export type Graph = Readonly<{ places: number; from: Int32Array; to: Int32Array }>;

/**
 * A crowd. Everything above `work` is what it is, and is what must be kept for it to carry on later: typed arrays a
 * place long (the holds and `lately` several times that), and two numbers. `work` is scratch, made anew each tick.
 */
export type Crowd = {
  readonly places: number;
  /** the walkers at each place, and their sum: a place's share of the crowd is the one over the other */
  walkers: Float32Array;
  total: number;
  /** how tired each place is of being stood on */
  tired: Float32Array;
  /** the imprint: the level the crowd's presence at each place is held at, and its holds (hold by hold) */
  trail: Float32Array;
  presenceHolds: Float64Array;
  /** the holds of each place's smell (hold by hold) */
  smellHolds: Float64Array;
  /** the scores of the last `LINGER` steps, a step after another and round again */
  lately: Float32Array;
  /** how many steps it has taken */
  steps: number;
  /** what each place was fed at the end of the last step (NaN: nothing); null before its first */
  fed: Float32Array | null;
  /** the words at each place: what was put in, fading, and its running sum, which the bell's level is read off */
  wordsLeft: Float32Array;
  wordsGrown: Float32Array;
  /** the places set aside (1), and for each place how many of its neighbours are not */
  aside: Uint8Array;
  open: Float32Array;
  readonly work: Work;
};

type Work = {
  share: Float32Array;
  /** what the smell feeds each place, and that with the words' level added (read only while there are words) */
  food: Float32Array;
  eaten: Float32Array;
  words: Float32Array;
  /** whether any place has words left */
  worded: boolean;
  feeding: Float32Array;
  smell: Float32Array;
  reachA: Float32Array;
  reachB: Float32Array;
  appeal: Float32Array;
  leaving: Float32Array;
  given: Float32Array;
};

/** The graph of these links between `places` places, each link walked either way and counted once. */
export function graphOf(places: number, links: readonly (readonly [number, number])[]): Graph {
  const both = new Float64Array(links.length * 2);
  links.forEach(([a, b], at) => {
    both[2 * at] = a * places + b;
    both[2 * at + 1] = b * places + a;
  });
  both.sort();
  const from = new Int32Array(places + 1);
  const to: number[] = [];
  let before = -1;
  for (const pair of both) {
    if (pair !== before) {
      const place = Math.floor(pair / places);
      from[place + 1] = (from[place + 1] ?? 0) + 1;
      to.push(pair - place * places);
      before = pair;
    }
  }
  for (let i = 0; i < places; i++) {
    from[i + 1] = (from[i + 1] ?? 0) + (from[i] ?? 0);
  }
  return { places, from, to: Int32Array.from(to) };
}

/** What of a crowd is kept for it to carry on later: all that it is, without its scratch and what `setAside` remakes. */
export type CrowdState = Pick<
  Crowd,
  | "places"
  | "walkers"
  | "total"
  | "tired"
  | "trail"
  | "presenceHolds"
  | "smellHolds"
  | "lately"
  | "steps"
  | "fed"
  | "wordsLeft"
  | "wordsGrown"
>;

/** How long each array of a crowd over `places` places is, where a place has more than one number in it. */
export const crowdLengths = (places: number): Readonly<Record<"holds" | "lately", number>> => ({
  holds: HOLDS * places,
  lately: LINGER * places,
});

/** A crowd holding this state, with new scratch and no place set aside yet: `setAside` is called before it steps. */
export function crowdOf(state: CrowdState): Crowd {
  const row = () => new Float32Array(state.places);
  return {
    ...state,
    aside: new Uint8Array(state.places),
    open: row(),
    work: {
      share: row(),
      food: row(),
      eaten: row(),
      words: row(),
      worded: state.wordsLeft.some((one) => one !== 0) || state.wordsGrown.some((one) => one !== 0),
      feeding: row(),
      smell: row(),
      reachA: row(),
      reachB: row(),
      appeal: row(),
      leaving: row(),
      given: row(),
    },
  };
}

/** A crowd over a graph with no walker anywhere yet: `setAside` gives every place taking part its least share. */
export function newCrowd(graph: Graph): Crowd {
  const n = graph.places;
  const { holds, lately } = crowdLengths(n);
  const crowd = crowdOf({
    places: n,
    walkers: new Float32Array(n),
    total: 0,
    tired: new Float32Array(n),
    trail: new Float32Array(n),
    presenceHolds: new Float64Array(holds),
    smellHolds: new Float64Array(holds),
    lately: new Float32Array(lately).fill(Number.NaN),
    steps: 0,
    fed: null,
    wordsLeft: new Float32Array(n),
    wordsGrown: new Float32Array(n),
  });
  setAside(crowd, graph, []);
  return crowd;
}

/** Sets these places aside and lets every other take part: the walkers on a place set aside are gone, and each place
 * taking part has its least share at least. Called whenever what is set aside changes. */
export function setAside(crowd: Crowd, graph: Graph, aside: Iterable<number>): void {
  const { walkers, total } = crowd;
  crowd.aside.fill(0);
  for (const place of aside) {
    crowd.aside[place] = 1;
  }
  let sum = 0;
  for (let i = 0; i < crowd.places; i++) {
    const share = total > 0 ? (walkers[i] ?? 0) / total : (walkers[i] ?? 0);
    walkers[i] = crowd.aside[i] ? 0 : Math.max(share, SPORE);
    sum += walkers[i] ?? 0;
  }
  crowd.total = sum;
  for (let i = 0; i < crowd.places; i++) {
    let open = 0;
    for (let p = graph.from[i] ?? 0; p < (graph.from[i + 1] ?? 0); p++) {
      open += crowd.aside[graph.to[p] ?? 0] ? 0 : 1;
    }
    crowd.open[i] = open;
  }
}

/** One step of the thinker's work: `scores` is how much each place smells of the thinker's state at it (NaN: no
 * smell). */
export function step(crowd: Crowd, graph: Graph, scores: Float32Array): void {
  const last = crowd.fed ?? Float32Array.from(scores);
  const feeding = smelt(crowd, scores);
  wordsOn(crowd);
  for (let q = 0; q < TICKS; q++) {
    if (q % FEED_EVERY === 0) {
      feed(crowd, graph, last, feeding, (q + FEED_EVERY) / TICKS);
    }
    tick(crowd, graph);
  }
  crowd.fed = Float32Array.from(feeding);
  crowd.steps += 1;
}

/** One step of the thinker's work for the smell alone: what `step` does to the smell's state, with no tick taken and
 * the words left where they are. For work the walkers have had their steps on already. */
export function smellStep(crowd: Crowd, scores: Float32Array): void {
  crowd.fed = Float32Array.from(smelt(crowd, scores));
  crowd.steps += 1;
}

/** The smell moved on by one step's scores, short of the count of steps: what the step feeds each place, in the
 * crowd's scratch. */
function smelt(crowd: Crowd, scores: Float32Array): Float32Array {
  const n = crowd.places;
  const slot = crowd.steps % LINGER;
  crowd.lately.set(scores, slot * n);
  const feeding = crowd.work.feeding;
  lingering(crowd, slot, feeding);
  for (let i = 0; i < n; i++) {
    const smell = feeding[i] ?? Number.NaN;
    // (a place with no smell now holds what its smell last stood at, sinking)
    const level = held(crowd.smellHolds, n, i, Number.isNaN(smell) ? 0 : Math.max(smell, 0), SMELL_KEEPS);
    feeding[i] = Number.isNaN(smell) ? Number.NaN : Math.max(smell, TAIL * Math.fround(level));
  }
  return feeding;
}

/** Words put in: `scores` is how near each place is to what was said (NaN: it has nothing to set against words). Only
 * nearness above the ordinary feeds: words bring forward what they are near, and hold nothing back. What is put in
 * adds to what is still there from words before. A place set aside takes none, as it has no smell: what is still in
 * front of the thinker is not brought to mind, now or when it leaves. */
export function putWords(crowd: Crowd, scores: Float32Array): void {
  for (let i = 0; i < crowd.places; i++) {
    const near = scores[i] ?? Number.NaN;
    if (near > 0 && !crowd.aside[i]) {
      crowd.wordsLeft[i] = (crowd.wordsLeft[i] ?? 0) + near;
      crowd.work.worded = true;
    }
  }
}

/**
 * Steps with no new work, for the crowd to move on what it has been given before it is read. In each the words move
 * on a step along their bell and the crowd takes a step's ticks, fed what the last step of the thinker's work left
 * each place and the words as they now stand. Nothing of the smell is moved on: not what lingers of it, not its tail,
 * not the count of steps. The walkers move, places tire, and the imprint is marked where they stand, as in any tick.
 * A crowd that has taken no step yet has nothing to settle on.
 */
export function settle(crowd: Crowd, graph: Graph, steps: number): void {
  const fed = crowd.fed;
  if (fed === null) {
    return;
  }
  for (let s = 0; s < steps; s++) {
    wordsOn(crowd);
    feed(crowd, graph, fed, fed, 1);
    for (let q = 0; q < TICKS; q++) {
      tick(crowd, graph);
    }
  }
}

/** Each place's share of the crowd. */
export function standing(crowd: Crowd): Float32Array {
  const { walkers, total } = crowd;
  return total > 0 ? walkers.map((one) => one / total) : Float32Array.from(walkers);
}

/** A level that fades and never quite goes, moved on by one time: each hold keeps its part of itself or rises to what
 * is there now, whichever is the more, and the level is the holds weighed together. */
function held(holds: Float64Array, n: number, place: number, now: number, keeps: readonly number[]): number {
  let level = 0;
  for (let q = 0; q < HOLDS; q++) {
    const at = q * n + place;
    const hold = Math.max((holds[at] ?? 0) * (keeps[q] ?? 0), now);
    holds[at] = hold;
    level += (HOLD_PARTS[q] ?? 0) * hold;
  }
  return level;
}

/** The words moved on by one step: at each place what was put in fades, its running sum grows by it and fades with
 * it, and the level the walkers are fed is read off the sum. Words too faint to count are gone. */
function wordsOn(crowd: Crowd): void {
  if (!crowd.work.worded) {
    return;
  }
  const { wordsLeft, wordsGrown } = crowd;
  const level = crowd.work.words;
  let any = false;
  for (let i = 0; i < crowd.places; i++) {
    const left = wordsLeft[i] ?? 0;
    const grown = wordsGrown[i] ?? 0;
    if (left === 0 && grown === 0) {
      level[i] = 0;
      continue;
    }
    const sum = WORDS_KEEP * (grown + left);
    const now = WORDS_KEEP * left;
    if (now < WORDS_GONE && WORDS_LEVEL * sum < WORDS_GONE) {
      wordsLeft[i] = 0;
      wordsGrown[i] = 0;
      level[i] = 0;
    } else {
      wordsLeft[i] = now;
      wordsGrown[i] = sum;
      level[i] = WORDS_LEVEL * sum;
      any = true;
    }
  }
  crowd.work.worded = any;
}

/** Each place's smell as it lingers: the scores of the last steps weighed by how old each is. A place with no score in
 * any of them has none (NaN); a step it had no score at counts as nothing. */
function lingering(crowd: Crowd, slot: number, into: Float32Array): void {
  const n = crowd.places;
  const steps = Math.min(crowd.steps + 1, LINGER);
  const all = LINGER_WEIGHTS.slice(0, steps).reduce((sum, one) => sum + one, 0);
  if (all <= 0) {
    into.fill(Number.NaN);
    return;
  }
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let any = false;
    for (let old = 0; old < steps; old++) {
      const score = crowd.lately[((slot - old + LINGER) % LINGER) * n + i] ?? Number.NaN;
      if (!Number.isNaN(score)) {
        any = true;
        sum += (LINGER_WEIGHTS[old] ?? 0) * score;
      }
    }
    into[i] = any ? sum / all : Number.NaN;
  }
}

/** Sets each place's food `part` of the way from what it was last fed to what this step feeds it, and spreads the
 * smell of it over the links: a place smells of the best-fed place within `REACH` links, thinned at each link. */
function feed(crowd: Crowd, graph: Graph, last: Float32Array, feeding: Float32Array, part: number): void {
  const { smell, reachA, reachB } = crowd.work;
  const smelt = crowd.work.food;
  const { aside } = crowd;
  const { from, to } = graph;
  const n = crowd.places;
  for (let i = 0; i < n; i++) {
    const a = last[i] ?? Number.NaN;
    const b = feeding[i] ?? Number.NaN;
    const now = Number.isNaN(a) ? b : Number.isNaN(b) ? a : (1 - part) * a + part * b;
    smelt[i] = Number.isNaN(now) ? 0 : now;
  }
  const food = eatenOf(crowd);
  let reached: Float32Array = food;
  for (let q = 0; q < REACH; q++) {
    const next = q % 2 === 0 ? reachA : reachB;
    for (let i = 0; i < n; i++) {
      if (aside[i]) {
        smell[i] = 0;
        next[i] = food[i] ?? 0;
        continue;
      }
      let best = 0;
      for (let p = from[i] ?? 0; p < (from[i + 1] ?? 0); p++) {
        const j = to[p] ?? 0;
        if (!aside[j] && (reached[j] ?? 0) > best) {
          best = reached[j] ?? 0;
        }
      }
      smell[i] = THIN * best;
      next[i] = Math.max(food[i] ?? 0, smell[i] ?? 0);
    }
    reached = next;
  }
}

/** What a walker is fed at each place: the smell's food, and where there are words their level beside it. */
function eatenOf(crowd: Crowd): Float32Array {
  const { food, eaten, words, worded } = crowd.work;
  if (!worded) {
    return food;
  }
  for (let i = 0; i < crowd.places; i++) {
    eaten[i] = (food[i] ?? 0) + WORDS * (words[i] ?? 0);
  }
  return eaten;
}

/** One tick: each place's appeal; a share of each place's walkers leaves along its links, more of it the more
 * appealing its neighbours are beside it, to each neighbour by its appeal; walkers breed or die where they now stand;
 * the imprint is marked. The sum taken at the end is what makes the walkers shares of one crowd at the next tick. */
function tick(crowd: Crowd, graph: Graph): void {
  const { walkers, tired, trail, aside, open, total } = crowd;
  const { share, smell, appeal, leaving, given } = crowd.work;
  // (`food`: all that feeds a walker, as `feed` left it; `smelt`: the smell's part of it alone)
  const smelt = crowd.work.food;
  const food = crowd.work.worded ? crowd.work.eaten : smelt;
  const { from, to } = graph;
  const n = crowd.places;

  for (let i = 0; i < n; i++) {
    const here = total > 0 ? (walkers[i] ?? 0) / total : (walkers[i] ?? 0);
    share[i] = here;
    const full = (share[i] ?? 0) * SLOTS;
    const filled = full / (1 + full);
    appeal[i] = aside[i]
      ? 0
      : Math.exp(
          PULL *
            ((food[i] ?? 0) +
              IMPRINT * (trail[i] ?? 0) +
              SCENT * (smell[i] ?? 0) +
              HERD * filled -
              CROWDING * full -
              TIRE * (tired[i] ?? 0)),
        );
  }

  for (let i = 0; i < n; i++) {
    let around = 0;
    for (let p = from[i] ?? 0; p < (from[i + 1] ?? 0); p++) {
      around += appeal[to[p] ?? 0] ?? 0;
    }
    const here = share[i] ?? 0;
    const ways = open[i] ?? 0;
    if (ways > 0 && around > 0 && here > 0) {
      const own = ways * (appeal[i] ?? 0);
      const out = MOVE * (1 - own / (own + around)) * here;
      leaving[i] = out;
      given[i] = out / around;
    } else {
      leaving[i] = 0;
      given[i] = 0;
    }
  }

  let sum = 0;
  for (let i = 0; i < n; i++) {
    let coming = 0;
    for (let p = from[i] ?? 0; p < (from[i + 1] ?? 0); p++) {
      coming += given[to[p] ?? 0] ?? 0;
    }
    const here = share[i] ?? 0;
    const full = here * SLOTS;
    const filled = full / (1 + full);
    const weary = tired[i] ?? 0;
    const marked = trail[i] ?? 0;
    const fedBy = food[i] ?? 0;
    const stay = here - (leaving[i] ?? 0) + (appeal[i] ?? 0) * coming;
    let now = stay > 0 ? stay * Math.exp(BREED * (fedBy + IMPRINT * marked - CAP * full - TIRE * weary)) : stay;
    if (!aside[i] && now < SPORE) {
      now = SPORE;
    }
    walkers[i] = now;
    sum += walkers[i] ?? 0;
    tired[i] = weary + GAIN * filled - RECOVER * weary;
    // (guarded: a place is marked only by the share of what feeds it that is its smell, so that the imprint cannot
    // keep a crowd on a place by itself and then mark it for being there; words are no part of either side of it)
    const ofSmell = Math.max(smelt[i] ?? 0, 0);
    const presence = Math.fround(filled * (ofSmell / (ofSmell + IMPRINT * marked + 1e-9)));
    trail[i] = held(crowd.presenceHolds, n, i, presence, PRESENCE_KEEPS);
  }
  crowd.total = sum;
}
