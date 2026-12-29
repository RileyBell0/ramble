/**
 * Making room in the thinker's context: what stands outside the thinker's loop (`thinker.ts`) and decides where its
 * thinking divides and what leaves it, and when. The loop only takes in what this sends: a division, a cut.
 *
 * - The cutter, a small model, is asked where the open thinking (what comes after the last division) divides, once it
 *   has grown by `CUT_AT`; in the background, so the thinker works on. Where it proposes no place it is asked again
 *   once the thinking has grown as much again.
 * - A checkpoint makes room and chooses the memory again. One is begun each time the thinking is divided, and goes on
 *   only where enough divided-off thinking could leave (`CHAIN_CHARS`), the newest pieces always kept in front
 *   (`FRONT_KEPT`); and one is begun at the start, when the thinker has replied and has no memory yet. Its steps, each kept as it goes so one stopped part-way asks nothing twice: choose
 *   what leaves (the hold read); ask the thinker what it is doing; let it clean up its view; then wait for what leaves
 *   to be learned, cut it, and take the memory the curator chooses.
 * - A big view is due once `VIEW_EVERY` of work has come since the last, or where the person asks for one. Where one is due
 *   at a cut, the cut asks the thinker what it is doing and brings it; a cut with none due does neither. Where one is due
 *   with no cut, the thinker is asked the same and the view is added at the end of its context, nothing else in it changed
 *   and nothing leaving. The question goes after its request as it stands, and is then dropped, so the cache holds.
 * - There is no size at which thinking simply has to leave.
 *
 * This is what stands behind the thinker's `settle` (`thinker.ts`): what has arrived is taken into its context there
 * (`withArrival`), it is held there while a checkpoint is under way or while it is at rest (`mustWait`, `resting`), and
 * `nextRoomStep` says the next thing to do to make room, from what is held alone. What does each step (the cutter, the
 * hold read, the pause, the clean-up, learning and the curator) is given from outside (`create-thinker.ts`).
 */

import { CHARS_PER_TOKEN } from "../lib/tokens.ts";
import { logFor } from "../log/log.ts";
import type { Block, Context, Memory, MemoryChunk, Notification, Source, Stretch } from "../shared/context/types.ts";
import { frontView } from "../shared/context/util.ts";
import { messagesInView, unopenedIn } from "./discuss.ts";

const log = logFor("thinker");

/** Something that has arrived for the thinker and is not yet in its context. */
export type Arrival =
  /** word of messages, from the speaker or the chat */
  | Readonly<{ kind: "notifications"; of: readonly Notification[] }>
  /** memory brought in between its steps: a small look at what its work is near */
  | Readonly<{ kind: "memories"; at: Temporal.Instant; memories: readonly MemoryChunk[] }>
  /** where the thinking divides: how many blocks of the thinking, counted from its very beginning, come before the
   * place (so a place worked out before a cut still names the same place after it: `Thinking.left`) */
  | Readonly<{ kind: "division"; at: number }>;

/** What the harness holds of the thinker's work: its context, and what is known of it beside. Enough to carry on from
 * exactly here. */
export type Thinking = Readonly<{
  context: Context;
  /** what has arrived, in the order it came, not yet taken in */
  arrived: readonly Arrival[];
  /** how many blocks of the thinking have left the context at cuts, over its whole life: the context's first block is
   * the thinking's block number `left` */
  left: number;
  /** where the thinking still in the context has been divided into the pieces that are learned: for each division,
   * how many blocks of the thinking, counted from its very beginning, come before it */
  divisions: readonly number[];
  /** the regions drawn in the thinking still in the context, oldest first, and the number the next one gets */
  regions: readonly Region[];
  nextRegion: number;
  /** the number this chat's first region had: its recent history, and what the dreamer starts a look from, reach back
   * no further */
  firstRegion: number;
  /** when each reply was begun, by the block of the thinking it begins at, for as far back as the context goes: what
   * the thinker's now and a region's times are said from */
  repliesBegan: readonly Readonly<{ block: number; at: Temporal.Instant }>[];
}>;

/** A thinker that has not thought yet. */
export function freshThinking(firstRegion: number, now: Temporal.Instant): Thinking {
  return {
    context: {
      at: now,
      ids: { memories: new Map(), entries: new Map(), sources: new Set() },
      memories: null,
      sources: [],
      recent: [],
      frontSummary: null,
      blocks: [],
    },
    arrived: [],
    left: 0,
    divisions: [],
    regions: [],
    nextRegion: firstRegion,
    firstRegion,
    repliesBegan: [],
  };
}

/** Where the thinking stands: how many blocks of it there have been, from its very beginning. */
export const endOf = (thinking: Thinking): number => thinking.left + thinking.context.blocks.length;

/** Whether its model is being asked for a reply, as the thinking stands: nothing has come since a reply was begun. */
export const isReplying = (thinking: Thinking): boolean => thinking.repliesBegan.at(-1)?.block === endOf(thinking);

/** When the thinker was generating what it wrote in these blocks of the thinking (from `first` up to, not including,
 * `to`): when the first reply with words of its own there began, and the last (null: it wrote nothing there). */
export function generated(
  { context, left, repliesBegan }: Thinking,
  first: number,
  to: number,
): Readonly<{ began: Temporal.Instant | null; last: Temporal.Instant | null }> {
  const own = context.blocks.flatMap((block, index) =>
    left + index >= first && left + index < to && isOwnWork(block) ? [left + index] : [],
  );
  const when = (block: number | undefined): Temporal.Instant | null =>
    block === undefined ? null : (repliesBegan.findLast((one) => one.block <= block)?.at ?? null);
  return { began: when(own[0]), last: when(own.at(-1)) };
}

/**
 * At rest: it has not thought yet, or its last reply made no call. Memory brought in
 * since does not change that (a small look is added and it rests on); a message arriving does, as does a call's
 * result. Read from what it holds alone, so a thinker carried on rests or works on exactly as it was.
 */
export function resting(thinking: Thinking): boolean {
  const last = thinking.context.blocks.findLast((block) => block.kind !== "view");
  return last === undefined || last.kind === "text" || last.kind === "reasoning";
}

/** An arrival taken into what the thinker holds: word of messages and memory brought in, each a block at the end of
 * its context; a division noted. */
export function withArrival(thinking: Thinking, arrival: Arrival): Thinking {
  const { context, divisions } = thinking;
  const withBlock = (block: Block): Thinking => ({
    ...thinking,
    context: { ...context, blocks: [...context.blocks, block] },
  });
  switch (arrival.kind) {
    case "notifications":
      return withBlock({ kind: "notifications", of: [...arrival.of] });
    case "memories":
      return withBlock({ kind: "view", at: arrival.at, memories: [...arrival.memories], unasked: true, atCut: false });
    case "division":
      // (a place is taken where it is past the last division and within the thinking still here)
      return arrival.at > (divisions.at(-1) ?? thinking.left) && arrival.at <= thinking.left + context.blocks.length
        ? withDivision(thinking, arrival.at)
        : thinking;
  }
}

/** The order arrivals are taken in at a settle: where the thinking divides; then memory brought in; word of messages
 * last, so it is the last thing the model reads before it is asked (a request never ends on the thinker's own
 * words). */
const TAKEN_IN_ORDER: readonly Arrival["kind"][] = ["division", "memories", "notifications"];

/** Everything that has arrived taken into the context, in the order above; those of one kind in the order they came. */
export function withArrivals(thinking: Thinking): Thinking {
  const inOrder = TAKEN_IN_ORDER.flatMap((kind) => thinking.arrived.filter((one) => one.kind === kind));
  return inOrder.reduce(withArrival, { ...thinking, arrived: [] });
}

/**
 * The thinking with its oldest `leaving` blocks gone. What they held that the thinker still has (a source it met and
 * has not dismissed) joins the sources kept at the front; what it dismissed leaves with them. The summary of what
 * left stands at the head of its reasoning (null: the one before stays). Every view stays where it was made; one whose
 * place has left is kept at the front while work done with it is still here.
 */
export function withoutOldest(thinking: Thinking, leaving: number, summary: string | null): Thinking {
  const { context } = thinking;
  const going = context.blocks.slice(0, leaving);
  const kept = going.flatMap((block): Source[] => {
    if (block.kind !== "result" || block.is === null || block.dismissed) {
      return [];
    }
    const { kind: _kind, callId: _callId, ...source } = block;
    return [source];
  });
  const left = thinking.left + leaving;
  const staying = context.blocks.slice(leaving);
  const lastGoing = going.findLast(isBigView);
  const nextView = staying.findIndex(isBigView);
  const doneWithIt = staying.slice(0, nextView === -1 ? staying.length : nextView).some(isOwnWork);
  const inForce = lastGoing === undefined ? context.memories : { at: lastGoing.at, memories: lastGoing.memories };
  return {
    ...thinking,
    context: {
      ...context,
      sources: [...context.sources.filter((one) => !one.dismissed), ...kept],
      frontSummary: summary ?? context.frontSummary,
      memories: doneWithIt ? inForce : null,
      blocks: staying,
    },
    left,
    divisions: thinking.divisions.filter((at) => at > left),
    regions: thinking.regions.filter((region) => region.from >= left),
    // (the reply the first block still here is in is kept, where it began before that block)
    repliesBegan: thinking.repliesBegan.slice(
      Math.max(
        0,
        thinking.repliesBegan.findLastIndex((one) => one.block <= left),
      ),
    ),
  };
}

/** The context with the numbers nothing in it holds any longer freed (M3, E12, S5), so they may be given again. */
export function idsFreed(context: Context): Context {
  const memories = new Set<string>();
  const entries = new Set<string>();
  const note = (memory: Memory): void => {
    memories.add(memory.databaseId);
    for (const entry of [...(memory.firstLook?.entries ?? []), ...memory.entries, ...memory.addedLater]) {
      entries.add(entry.databaseId);
    }
  };
  const noteAll = (chunks: readonly MemoryChunk[]): void => {
    for (const chunk of chunks) {
      for (const one of Array.isArray(chunk) ? chunk : "cluster" in chunk ? chunk.cluster.flat() : [chunk]) {
        note(one);
      }
    }
  };
  const sources = [...context.sources, ...context.blocks.flatMap((block) => (block.kind === "result" ? [block] : []))];
  noteAll(context.memories?.memories ?? []);
  noteAll([context.recent]);
  noteAll(context.blocks.flatMap((block) => (block.kind === "view" ? block.memories : [])));
  noteAll(sources.flatMap((source) => (source.beside === null ? [] : [source.beside])));
  const still = (ids: ReadonlyMap<string, number>, held: ReadonlySet<string>): Map<string, number> =>
    new Map([...ids].filter(([id]) => held.has(id)));
  return {
    ...context,
    ids: {
      memories: still(context.ids.memories, memories),
      entries: still(context.ids.entries, entries),
      sources: new Set(sources.filter((source) => source.is !== null).map((source) => source.id)),
    },
  };
}

/**
 * About how much of the thinker's own work these blocks are, in characters. What it thought,
 * said and asked for counts whole. What came back counts whole too, unless it is something held (a file, a message):
 * that is a source, kept or dismissed apart from the thinking, and counts as its tag alone. Memory counts next to
 * nothing: a `recall`'s result and a memory beside a source a line each, a view or word of messages nothing. So one
 * big read or one look at memory does not by itself make the thinking due a division or a cut.
 */
export function sizeOf(blocks: readonly Block[]): number {
  const recalls = new Set(
    blocks.flatMap((block) => (block.kind === "call" && block.name === "recall" ? [block.id] : [])),
  );
  return blocks.reduce((sum, block) => sum + sizeOfBlock(block, recalls), 0);
}

function sizeOfBlock(block: Block, recalls: ReadonlySet<string>): number {
  switch (block.kind) {
    case "reasoning":
    case "text":
      return block.text.length;
    case "call":
      return JSON.stringify(block.args).length;
    case "result":
      if (block.is !== null) {
        return JSON.stringify(block.attrs).length + (block.beside === null ? 0 : ONE_LINE);
      }
      return recalls.has(block.callId) ? ONE_LINE : block.text.length;
    case "view":
    case "notifications":
      return 0;
  }
}

/** What memory shown in a call's result counts as: a line. */
const ONE_LINE = 30;

/** How big the open thinking grows before the cutter is asked where it divides, and how much more before it is asked
 * again where it proposed no place. */
export const CUT_AT = 8_000;

/** How much divided-off thinking must be able to leave before a cut is made: under it nothing is cut, since each cut
 * costs a pause and a new view. */
export const CHAIN_CHARS = 32_000;

/** How much of the thinker's work comes after its last big view before another is added, whether or
 * not a cut is made: a view is added at the end of the context, and a cut is made only for room. No view counts as work, and a small look is not a big view. */
export const VIEW_EVERY = 45_000;

/** How many of the newest divided-off pieces stay in front of the thinker at a cut, so it always has a decent run of
 * its own reasoning before it. */
export const FRONT_KEPT = 2;

/** How much of the thinker's work comes, in tokens, before a small look at memory is due between its steps, so that
 * memory keeps up with the work between cuts. The look itself is not counted: the count starts after it. */
export const SMALL_LOOK_EVERY = 3_000;

/** What making room holds beside the thinking itself. */
export type Room = Readonly<{
  /** the cutter: `out`, how big the open thinking was when a question still unanswered went out (null: none is out; a
   * run carried on starts with none); `leftOpenAt`, how big it was when the cutter last proposed no place */
  cutter: Readonly<{ out: number | null; leftOpenAt: number | null }>;
  /** the checkpoint under way (null: none), with what its steps have come to: `sized`, it was begun for size, so it
   * is dropped where too little would leave; `leaving`, how many of the context's blocks leave (null: not chosen
   * yet); `doing`, what the thinker said it is doing (null: not asked yet); `cleanedUp`, it has cleaned up its view */
  checkpoint: Readonly<{ sized: boolean; leaving: number | null; doing: string | null; cleanedUp: boolean }> | null;
  /** a view being added between cuts, begun and not yet there (not said: none is) */
  adding?: boolean;
  /** how much work done since the last big view has left at cuts that brought none (not said: none has). Counted
   * only where that view has left too: one still among the blocks has all the work since it after it */
  workGone?: number;
  /** the last division a checkpoint was begun for (null: none yet): one is begun once for each division, so a
   * checkpoint that let too little go is not begun again until the thinking is divided again */
  begunFor: number | null;
  /** whether small looks are made at all (the run's config) */
  smallLooks: boolean;
  /** the person has asked for a new view, and it is not yet begun */
  viewAsked?: boolean;
}>;

export const freshRoom = (smallLooks: boolean): Room => ({
  cutter: { out: null, leftOpenAt: null },
  checkpoint: null,
  begunFor: null,
  smallLooks,
});

/** The least a region holds, in characters of the thinker's own work. */
export const REGION_CHARS = 8_000;

/** A region: its number, given as it is drawn (each the next after the one before), and the blocks of the thinking it
 * is made of, from `from` up to, not including, `to`, counted from the thinking's beginning. */
export type Region = Readonly<{ number: number; from: number; to: number }>;

/**
 * The thinking with a division put in, and the next region drawn where there is one now: the pieces the cutter divided
 * off since the last region, taken together, hold a region's worth of the thinker's own work. A region stays as it was
 * drawn. Learning learns by these, and a cut lets whole regions go, so the two always agree on where a region ends.
 */
function withDivision(thinking: Thinking, at: number): Thinking {
  const { context, left, regions, nextRegion } = thinking;
  const from = regions.at(-1)?.to ?? left;
  const divided = { ...thinking, divisions: [...thinking.divisions, at] };
  return sizeOf(context.blocks.slice(from - left, at - left)) < REGION_CHARS
    ? divided
    : { ...divided, regions: [...regions, { number: nextRegion, from, to: at }], nextRegion: nextRegion + 1 };
}

/** The number of the first region still in the context, or of the next to be drawn where it holds none: every region
 * numbered before it is behind the thinker. */
export const firstHeld = (thinking: Thinking): number => thinking.regions[0]?.number ?? thinking.nextRegion;

/** Whether a block is the thinker's own: what its model generated, and not what came back or was brought. */
export const isOwnWork = (block: Block | undefined): boolean =>
  block?.kind === "reasoning" || block?.kind === "text" || block?.kind === "call";

/** Whether the thinker has thought past a region: its model has replied since. */
export function thoughtPast(region: Region, thinking: Thinking): boolean {
  return thinking.context.blocks.slice(Math.max(0, region.to - thinking.left)).some(isOwnWork);
}

/** The regions that could leave at a cut, oldest first: those the thinker has thought past, less the newest
 * `FRONT_KEPT` of them, which stay in front of it. */
export function regionsThatCouldLeave(thinking: Thinking): Region[] {
  const { regions } = thinking;
  const notYet = regions.findIndex((region) => !thoughtPast(region, thinking));
  const past = notYet === -1 ? regions : regions.slice(0, notYet);
  return past.slice(0, Math.max(0, past.length - FRONT_KEPT));
}

/** The next thing to do to make room; `nothing` where nothing is due. */
export type RoomStep =
  | Readonly<{ do: "ask the cutter" }>
  | Readonly<{ do: "begin a checkpoint"; sized: boolean; for: number | null }>
  | Readonly<{ do: "choose what leaves"; of: readonly Region[] }>
  | Readonly<{ do: "ask what it is doing" }>
  | Readonly<{ do: "let it clean up" }>
  /** `doing`: null where no big view is due, and the cut brings none */
  | Readonly<{ do: "cut"; leaving: number; doing: string | null }>
  | Readonly<{ do: "add a view" }>
  | Readonly<{ do: "bring a small look" }>
  | Readonly<{ do: "nothing" }>;

/** What is next, from what the thinker and making room hold alone. */
export function nextRoomStep(thinking: Thinking, room: Room): RoomStep {
  const { context, divisions, left } = thinking;
  const { cutter, checkpoint } = room;
  // the regions that could leave, and how many of the context's blocks they come to
  const could = regionsThatCouldLeave(thinking);
  const couldLeave = Math.max(0, (could.at(-1)?.to ?? left) - left);
  if (checkpoint !== null) {
    if (checkpoint.leaving === null) {
      return { do: "choose what leaves", of: could };
    }
    if (checkpoint.doing === null && viewDue(thinking, room)) {
      return { do: "ask what it is doing" };
    }
    return checkpoint.cleanedUp
      ? { do: "cut", leaving: checkpoint.leaving, doing: checkpoint.doing }
      : { do: "let it clean up" };
  }
  const open = openSize(thinking);
  if (cutter.out === null && open >= CUT_AT && (cutter.leftOpenAt === null || open - cutter.leftOpenAt >= CUT_AT)) {
    return { do: "ask the cutter" };
  }
  // a checkpoint for size: once for each new division, and not begun at all where everything that could leave comes
  // to too little (the hold read is then not asked)
  const divided = divisions.at(-1) ?? null;
  if (divided !== null && divided !== room.begunFor && sizeOf(context.blocks.slice(0, couldLeave)) >= CHAIN_CHARS) {
    return { do: "begin a checkpoint", sized: true, for: divided };
  }
  if (frontView(context) === null && context.blocks.some((block) => block.kind === "text" || block.kind === "call")) {
    return { do: "begin a checkpoint", sized: false, for: room.begunFor };
  }
  if (viewDue(thinking, room)) {
    return { do: "add a view" };
  }
  // (two askings ahead of the cutter, the thinker waits for its answer before anything more is brought in)
  if (mustWait(thinking, room)) {
    return { do: "nothing" };
  }
  return room.smallLooks && smallLookDue(context) ? { do: "bring a small look" } : { do: "nothing" };
}

/** Whether the thinker must wait before it asks its model: a checkpoint is under way, whose cut it is to take first;
 * or it is two askings ahead of the cutter. */
export function mustWait(thinking: Thinking, room: Room): boolean {
  return room.checkpoint !== null || (room.cutter.out !== null && openSize(thinking) - room.cutter.out >= CUT_AT);
}

/** How big the open thinking is: what comes after the last division. */
function openSize(thinking: Thinking): number {
  const { context, divisions, left } = thinking;
  return sizeOf(context.blocks.slice(Math.max(0, (divisions.at(-1) ?? left) - left)));
}

/**
 * A small look is due: since memory was last put in front of the thinker (a view, a small look, a recall's result) its
 * replies and their results have come to `SMALL_LOOK_EVERY` tokens. Read from the context alone, so a thinker carried
 * on looks where it would have.
 */
export function smallLookDue(context: Context): boolean {
  const recalls = new Set(
    context.blocks.flatMap((block) => (block.kind === "call" && block.name === "recall" ? [block.id] : [])),
  );
  const last = context.blocks.findLastIndex(
    (block) => block.kind === "view" || (block.kind === "result" && recalls.has(block.callId)),
  );
  const since = context.blocks
    .slice(last + 1)
    .flatMap((block): unknown[] => (block.kind === "call" ? [block.args] : "text" in block ? [block.text] : []));
  return JSON.stringify(since).length / CHARS_PER_TOKEN >= SMALL_LOOK_EVERY;
}

/** Whether a block is the big view, made at a cut. */
const isBigView = (block: Block): block is Extract<Block, { kind: "view" }> => block.kind === "view" && block.atCut;

/** How much work has been done since the last big view, what has left of it included. */
export const workSinceView = ({ context }: Thinking, { workGone = 0 }: Room): number =>
  sizeSinceView(context) + (context.blocks.some(isBigView) ? 0 : workGone);

const sizeSinceView = ({ blocks }: Context): number => sizeOf(blocks.slice(blocks.findLastIndex(isBigView) + 1));

/** Whether the thinker is to have a big view: it has none, the person asked, enough work has come since the last, or
 * one was begun and stopped. */
const viewDue = (thinking: Thinking, room: Room): boolean =>
  thinking.context.blocks.some(isOwnWork) &&
  (frontView(thinking.context) === null ||
    room.adding === true ||
    room.viewAsked === true ||
    workSinceView(thinking, room) >= VIEW_EVERY);

/** What making room is given to do its steps with. */
export type RoomHandles = Readonly<{
  /** whatever has arrived for the thinker since it was last taken (none: nothing has) */
  takeArrivals(): Arrival[];
  /** resolves once something has arrived to take */
  waitForArrival(stop: AbortSignal): Promise<void>;
  /** asks the cutter where the open thinking divides -> the place, counted from the thinking's beginning (null: it
   * proposes none) */
  askCutter(thinking: Thinking, stop: AbortSignal): Promise<number | null>;
  /** the hold read: of these regions, which could leave, how many of the context's blocks may be let go: the oldest
   * regions it lets go, whole (0: none) */
  askWhatMayLeave(thinking: Thinking, of: readonly Region[], stop: AbortSignal): Promise<number>;
  /** asks the thinker what it is doing; its answer guides the curator and is not kept in its thinking */
  askWhatItIsDoing(context: Context, stop: AbortSignal): Promise<string>;
  /** lets the thinker clean up its view (what it dismisses leaves) -> the context after */
  letItCleanUp(context: Context, stop: AbortSignal): Promise<Context>;
  /** a small look at memory, for what the thinker's work is near -> the memories it brings (none: it brings nothing;
   * a look that brings nothing is still a look made, and the count to the next starts after it) */
  makeSmallLook(thinking: Thinking, stop: AbortSignal): Promise<readonly MemoryChunk[]>;
  /** the time now, for what is brought in */
  now(): Temporal.Instant;
  // What a cut waits for, in order. Settle is where the thinker is held until memory has caught up with it: were it to
  // go on regardless, what it left behind would not be in memory when it is cut, and it would be working from its
  // context alone.
  /** resolves once each of these sources, which is about to leave, has had its first look */
  waitForFirstLooks(sources: readonly Source[], stop: AbortSignal): Promise<void>;
  /** resolves once the first `leaving` blocks of the context are learned */
  waitUntilLearned(thinking: Thinking, leaving: number, stop: AbortSignal): Promise<void>;
  /** the summary of what leaves, which stands at the head of the thinker's reasoning after the cut (null: none) */
  summaryOfWhatLeaves(thinking: Thinking, leaving: number, stop: AbortSignal): Promise<string | null>;
  /** resolves once a dreamer's look that is under way, and that what now leaves the recent history makes due again,
   * has ended */
  waitForDreamer(after: Thinking, stop: AbortSignal): Promise<void>;
  /** the recent history as it is now that what left is learned (`after`: the thinking with it gone) */
  recentHistory(after: Thinking): Stretch;
  /** the curator: told of the thinker's work at a cut, before any of it leaves (`before`: the thinking with nothing
   * gone; `after`: as the cut leaves it) */
  followWork(before: Thinking, after: Thinking, stop: AbortSignal): Promise<void>;
  /** the curator: the memory chosen at a cut for what the thinker said it is doing, once it was told of the work */
  chooseMemory(after: Thinking, doing: string, stop: AbortSignal): Promise<readonly MemoryChunk[]>;
  /** the curator: the same for a view added with no cut. It takes in the work up to here itself, as any look between
   * cuts does */
  chooseMemoryBetweenCuts(at: Thinking, doing: string, stop: AbortSignal): Promise<readonly MemoryChunk[]>;
  /** the chat whose messages are to the thinker: it does not rest while it has one there unopened */
  chatWithIt: Notification["in"];
  /** tells the speaker the thinker has come to rest, with nothing waiting for it */
  tellItRested(context: Context): void;
  /** called with what is held after every change: what a run is saved from, and what learning follows */
  onChange(thinking: Thinking, room: Room): void;
}>;

/**
 * The thinker's `settle`, made from what the harness holds: each time the thinker has no call waiting for its result
 * it comes here, and this
 *   1. takes in everything that has arrived, in order;
 *   2. does whatever making room needs next, step by step, until nothing is due;
 *   3. where the thinker would rest with a message to it unopened, lists those again, which sets it going; where it
 *      is at rest, tells the speaker, and waits for something to arrive;
 *   4. hands the context back for the model to be asked with.
 * A step stopped part-way has changed nothing held, and is done again on carrying on.
 *
 * With it, `saw`: the thinker's context after each step of its own, a reply made or a call's result in, held as it
 * comes. A run stopped before the next settle has the reply and what its calls did, and does none of it twice.
 */
export function settleWith(
  from: Readonly<{ thinking: Thinking; room: Room }>,
  handles: RoomHandles,
): Readonly<{
  settle: (context: Context, stop: AbortSignal) => Promise<Context>;
  saw: (context: Context) => void;
  /** after a stop: the cutter's answer waited for where a question is out, and taken */
  finish: () => Promise<void>;
  /** the person asks for a new view: made at the thinker's next settle, or now where it is at rest, which it stays */
  askForView: () => void;
}> {
  let { thinking } = from;
  // (a question to the cutter that was out as the run ended is answered by nobody: it is asked again)
  let room: Room = { ...from.room, cutter: { ...from.room.cutter, out: null } };
  // the cutter's answer, where it has come and is not yet taken: it is asked in the background
  let cutterSaid: { place: number | null } | null = null;
  let cutterAnswered: Promise<void> = Promise.resolve();
  let toldRested = false;
  let viewAsked = Promise.withResolvers<void>();
  const hold = (next: Readonly<{ thinking?: Thinking; room?: Room }>): void => {
    thinking = next.thinking ?? thinking;
    room = next.room ?? room;
    handles.onChange(thinking, room);
  };

  const saw = (context: Context): void => hold({ thinking: { ...thinking, context } });

  const choosing = (from: Thinking, of: readonly Region[], stop: AbortSignal): Promise<number> =>
    log.during(
      "choosing what leaves",
      { of },
      () => handles.askWhatMayLeave(from, of, stop),
      (leaving) => ({ leaving }),
    );

  /**
   * The thinking with its oldest `leaving` blocks gone, and a new view of memory at its end where one is due (`doing`).
   * Nothing leaves until memory has it. In order: the first look of each source that leaves; what leaves, learned; its
   * summary; then it is cut. Then a dreamer's look that is behind; the numbers nothing in view holds any longer freed; the recent
   * history; and the curator's choice of memory.
   */
  const cut = async (from: Thinking, leaving: number, doing: string | null, stop: AbortSignal): Promise<Thinking> => {
    const going = from.context.blocks.slice(0, leaving);
    const sources = going.flatMap((block) => (block.kind === "result" && block.is !== null ? [block] : []));
    await log.during("waiting for first looks", {}, () => handles.waitForFirstLooks(sources, stop));
    let after = from;
    if (leaving > 0) {
      await log.during("waiting for learning", {}, () => handles.waitUntilLearned(from, leaving, stop));
      const summary = await log.during("waiting for the front summary", {}, () =>
        handles.summaryOfWhatLeaves(from, leaving, stop),
      );
      after = withoutOldest(from, leaving, summary);
      // (the thinker's now is when what it still holds began, so it moves at a cut and at nothing else)
      const at = generated(after, after.left, Number.POSITIVE_INFINITY).began ?? handles.now();
      after = { ...after, context: { ...after.context, at } };
      const left = after;
      await log.during("waiting for the dreamer", {}, () => handles.waitForDreamer(left, stop));
    }
    const recent = handles.recentHistory(after);
    const cleared = idsFreed({ ...after.context, recent });
    await handles.followWork(from, { ...after, context: cleared }, stop);
    const memories = doing === null ? null : await handles.chooseMemory({ ...after, context: cleared }, doing, stop);
    const view: Block[] =
      memories === null
        ? []
        : [{ kind: "view", at: handles.now(), memories: [...memories], unasked: false, atCut: true }];
    // (word of a message leaves with what leaves; one to it that it has not opened is listed again, or it never could)
    const still = new Set(messagesInView(cleared).map((one) => one.id));
    const of = unopenedIn(from.context, handles.chatWithIt).filter((one) => !still.has(one.id));
    const listed: Block[] = of.length === 0 ? [] : [{ kind: "notifications", of }];
    return { ...after, context: { ...cleared, blocks: [...cleared.blocks, ...view, ...listed] } };
  };

  /** the cutter's answer taken, where it has come */
  const takeCutter = (): void => {
    if (cutterSaid === null) {
      return;
    }
    const { place } = cutterSaid;
    const asked = room.cutter.out;
    const had = thinking.regions.length;
    cutterSaid = null;
    hold({
      thinking: place === null ? thinking : withArrival(thinking, { kind: "division", at: place }),
      room: { ...room, cutter: { out: null, leftOpenAt: place === null ? asked : null } },
    });
    if (place !== null) {
      log.happened("its thinking was divided", { at: place, regions: thinking.regions.slice(had) });
    }
  };

  const settle = async (context: Context, stop: AbortSignal): Promise<Context> => {
    saw(context);
    while (!stop.aborted) {
      // 1. what has arrived, and the cutter's answer where it has come
      takeCutter();
      hold({ thinking: withArrivals({ ...thinking, arrived: [...thinking.arrived, ...handles.takeArrivals()] }) });

      // 2. the next step of making room
      const step = nextRoomStep(thinking, room);
      switch (step.do) {
        case "ask the cutter": {
          hold({ room: { ...room, cutter: { ...room.cutter, out: openSize(thinking) } } });
          const open = thinking;
          const answer = log.during("asking where its thinking divides", {}, () => handles.askCutter(open, stop));
          cutterAnswered = answer.then(
            (place) => {
              cutterSaid = { place };
            },
            // (a cutter that failed proposed no place: it is asked again once the thinking has grown)
            () => {
              cutterSaid = { place: null };
            },
          );
          continue;
        }
        case "begin a checkpoint":
          hold({
            room: {
              ...room,
              begunFor: step.for,
              checkpoint: { sized: step.sized, leaving: null, doing: null, cleanedUp: false },
            },
          });
          continue;
        case "choose what leaves": {
          const leaving = step.of.length === 0 ? 0 : await choosing(thinking, step.of, stop);
          // (one begun for size is dropped where too little may leave: nothing cut, nothing more asked)
          const tooLittle =
            room.checkpoint?.sized === true && sizeOf(thinking.context.blocks.slice(0, leaving)) < CHAIN_CHARS;
          hold({
            room: {
              ...room,
              checkpoint: tooLittle || room.checkpoint === null ? null : { ...room.checkpoint, leaving },
            },
          });
          continue;
        }
        case "ask what it is doing": {
          const { context } = thinking;
          const doing = await log.during(
            "asking what it is doing",
            {},
            () => handles.askWhatItIsDoing(context, stop),
            (said) => ({ said }),
          );
          hold({ room: { ...room, checkpoint: room.checkpoint && { ...room.checkpoint, doing } } });
          continue;
        }
        case "let it clean up": {
          const { context } = thinking;
          const cleaned = await log.during("cleaning up its view", {}, () => handles.letItCleanUp(context, stop));
          hold({
            thinking: { ...thinking, context: cleaned },
            room: { ...room, checkpoint: room.checkpoint && { ...room.checkpoint, cleanedUp: true } },
          });
          continue;
        }
        case "cut": {
          const { leaving, doing } = step;
          const before = thinking;
          const blocks = [before.left, before.left + leaving];
          const after = await log.during("making a cut", { blocks, doing }, () => cut(before, leaving, doing, stop));
          // (one asked for as a cut without a view was made is still to come)
          const views =
            doing === null
              ? { workGone: workSinceView(before, room) - sizeSinceView(after.context) }
              : { workGone: 0, adding: false, viewAsked: false };
          hold({ thinking: after, room: { ...room, checkpoint: null, ...views } });
          continue;
        }
        case "add a view": {
          hold({ room: { ...room, viewAsked: false, adding: true } });
          const from = thinking;
          const asked = await log.during(
            "asking what it is doing",
            {},
            () => handles.askWhatItIsDoing(from.context, stop),
            (said) => ({ said }),
          );
          const memories = await log.during("adding a view", { doing: asked }, () =>
            handles.chooseMemoryBetweenCuts(from, asked, stop),
          );
          const view: Block = { kind: "view", at: handles.now(), memories: [...memories], unasked: false, atCut: true };
          const { context } = thinking;
          hold({
            thinking: { ...thinking, context: { ...context, blocks: [...context.blocks, view] } },
            room: { ...room, adding: false, workGone: 0 },
          });
          continue;
        }
        case "bring a small look": {
          const memories = await handles.makeSmallLook(thinking, stop);
          hold({ thinking: withArrival(thinking, { kind: "memories", at: handles.now(), memories }) });
          continue;
        }
        case "nothing":
          break;
      }

      // 3. two askings ahead of the cutter: its answer is waited for. At rest: the speaker is told, once, and
      // something to arrive is waited for
      // (the cutter's answer wakes a wait only while a question of its is out)
      const somethingComes = (): Promise<unknown> =>
        Promise.race([
          handles.waitForArrival(stop),
          viewAsked.promise,
          ...(room.cutter.out === null ? [] : [cutterAnswered]),
        ]);
      if (mustWait(thinking, room)) {
        await log.during("waiting for the cutter", {}, somethingComes);
        continue;
      }
      if (resting(thinking)) {
        const of = unopenedIn(thinking.context, handles.chatWithIt);
        if (of.length > 0) {
          hold({ thinking: withArrival(thinking, { kind: "notifications", of }) });
          log.happened("it would have rested with messages unopened", { messages: of.map((one) => `C${one.id}`) });
          continue;
        }
        if (!toldRested && thinking.context.blocks.length > 0) {
          handles.tellItRested(thinking.context);
          toldRested = true;
        }
        await log.during("at rest", {}, somethingComes);
        continue;
      }

      // 4. the thinker goes on
      toldRested = false;
      const now = handles.now();
      const { context, repliesBegan } = thinking;
      hold({
        thinking: {
          ...thinking,
          // (nothing of its own in its context yet: what it is about to generate is the first, and that is its now)
          context: context.blocks.some(isOwnWork) ? context : { ...context, at: now },
          repliesBegan: [...repliesBegan, { block: endOf(thinking), at: now }],
        },
      });
      return thinking.context;
    }
    return thinking.context;
  };

  const finish = async (): Promise<void> => {
    await cutterAnswered;
    takeCutter();
  };

  const askForView = (): void => {
    if (room.adding === true || room.viewAsked === true) {
      return;
    }
    log.happened("a new view was asked for");
    hold({ room: { ...room, viewAsked: true } });
    viewAsked.resolve();
    viewAsked = Promise.withResolvers();
  };

  return { settle, saw, finish, askForView };
}
