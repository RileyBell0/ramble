/**
 * The memories a curation chooses among: every memory and entry in the store scored once, and those of them that are
 * found. A view, a look or a recall by words that the crowd feeds is handed them from where the crowd stands
 * (`crowd.ts`), a few at a time. A recall by id, and any of them where there is no crowd, finds them by its roots and
 * the walk from them, with what the last view showed.
 */

import { goneFromStore } from "../store/rules.ts";
import type { Store } from "../store/store.ts";
import {
  addedNearRoot,
  addedTo,
  BY_REGION_ALONE,
  mixed,
  type RankSettings,
  rankOrder,
  regionsSince,
  type Scored,
  type Useful,
  wordsNear,
} from "./rank.ts";
import { type Reads, rows, type Thing } from "./reads.ts";
import { type Asked, rootsAmong, smells, visibleMemories } from "./roots.ts";
import { seedOf, type Way, walk } from "./walks.ts";

/** What bears on the choice that is in the thinker's context already, each memory by its database id. */
export type InView = Readonly<{
  /** the memories of its recent history: never shown in the view */
  recent: readonly string[];
  /** the memories the view this one replaces showed: each stays in the running, a little ahead */
  lastView: readonly string[];
  /** the entries that view showed: those of a memory it gave whole */
  lastViewEntries: readonly string[];
  /** the memories of the regions whose thinking is still in its context: never shown, and named by no tie */
  ownRegions: readonly string[];
  /** the block the view comes before: the walk's chance is drawn from it, so the same place chooses the same */
  before: number;
  /** every memory something in its context gives, with the fullest level it is given at there ("line": only listed) */
  given: ReadonlyMap<string, "whole" | "summary" | "gist" | "line">;
}>;

/** What a score takes from how things stand, beside what is asked with. */
export type Standing = Readonly<{
  /** the memories of the thinker's most recent work, its recent history and its own regions still in its context */
  recentWork: ReadonlySet<string>;
  /** the memories and entries the last view showed */
  lastView: ReadonlySet<string>;
  /** which memories (each with its entries) and entries (each with itself) mattered last time (null: none) */
  usefulOf: (holding: ReadonlyMap<string, readonly string[]>) => Useful | null;
  /** whether what the dreamer wrote or reworded counts as written lately */
  dreamersChanges: boolean;
}>;

export type Candidates = Readonly<{
  /** the memories to choose among, the best first */
  ranked: readonly Scored[];
  /** every memory there is anything in, by its id, with its score before a walk */
  memories: ReadonlyMap<string, Scored>;
  /** how each memory the walk found was come to */
  ways: ReadonlyMap<string, Way>;
  /** the memories the last view showed, as each now stands */
  lastView: ReadonlySet<string>;
  /** where the crowd fed the look: each memory it gave, with its place among those the crowd stands on that a view
   * may show (1: the most stood on) */
  crowd?: ReadonlyMap<string, number>;
}>;

/** The score of each of these memories that there is anything in, and of each entry in them. */
export function scoresOf(
  reads: Reads,
  asked: Pick<Asked, "text" | "state">,
  memories: readonly string[],
  settings: RankSettings,
  { recentWork, lastView, usefulOf, dreamersChanges }: Standing,
): Readonly<Record<"memories" | "entries", ReadonlyMap<string, Scored>>> {
  const entriesOf = new Map(
    memories.map((id) => [id, reads.linesOf(id).map((one) => one.id)] as const).filter(([, its]) => its.length > 0),
  );
  const ids = [...entriesOf.keys()];
  const entries = [...new Set([...entriesOf.values()].flat())];
  const holding = new Map<string, readonly string[]>([...entriesOf, ...entries.map((id) => [id, [id]] as const)]);

  const smell = smells(reads.db, ids, asked.state, recentWork, settings.regionSmells);
  const words = asked.text === null ? new Map<string, number>() : wordsNear(reads, ids, asked.text);
  const added = addedTo(holding, usefulOf(holding), regionsSince(reads, holding, dreamersChanges), lastView);
  const scored = (is: Thing["is"], id: string, near: number | null) =>
    [id, { is, id, near, score: (near ?? 0) + (added.get(id) ?? 0) }] as const;
  return {
    memories: new Map(
      ids.map((id) =>
        scored(
          "memory",
          id,
          mixed(smell.memories.get(id), words.get(id), smell.byRegionAlone.has(id) ? BY_REGION_ALONE : settings.shares),
        ),
      ),
    ),
    entries: new Map(entries.map((id) => scored("entry", id, smell.entries.get(id) ?? null))),
  };
}

/** Every memory there is anything in and every entry of one, scored as things stand for this look. */
function scored(
  reads: Reads,
  asked: Asked,
  inView: InView,
  settings: RankSettings,
  standing: Pick<Standing, "usefulOf" | "dreamersChanges">,
) {
  const { db } = reads;
  const recentWork = new Set([...inView.recent, ...inView.ownRegions]);
  const lastView = new Set(inView.lastView.flatMap((id) => standingNow(db, id) ?? []));
  const { memories, entries } = scoresOf(reads, asked, visibleMemories(db), settings, {
    ...standing,
    recentWork,
    lastView: new Set([...lastView, ...inView.lastViewEntries]),
  });
  /** whether a look may show a memory: there is something in it, and it is not the thinker's most recent work */
  const mayFind = (id: string): boolean => memories.has(id) && !recentWork.has(id);
  return { memories, entries, recentWork, lastView, mayFind };
}

export function candidates(
  reads: Reads,
  asked: Asked,
  inView: InView,
  settings: RankSettings,
  standing: Pick<Standing, "usefulOf" | "dreamersChanges">,
): Candidates {
  const { memories, entries, recentWork, lastView, mayFind } = scored(reads, asked, inView, settings, standing);

  const given = new Set(asked.starts.map((one) => one.id));
  const listed = asked.startsAlone ? [] : rootsAmong([...memories.values(), ...entries.values()], recentWork);
  const roots = [...asked.starts, ...listed.filter((one) => !given.has(one.id))];
  const found = walk(
    reads,
    roots,
    (id) => (memories.get(id) ?? entries.get(id))?.score ?? 0,
    mayFind,
    seedOf(inView.before),
  );

  // (a look that starts from what it is given alone is asked about that, and does not follow on from the last view)
  const held = asked.startsAlone ? [] : [...lastView].filter(mayFind);
  const ranked = rankOrder(
    [...new Set([...found.keys(), ...held])].flatMap((id) => {
      const one = memories.get(id);
      const way = found.get(id);
      return one === undefined ? [] : { ...one, score: one.score + (way === undefined ? 0 : addedNearRoot(way.steps)) };
    }),
  );
  return { ranked, memories, ways: found, lastView };
}

/** What a curation the crowd feeds chooses among, a view's or a look's: every memory scored as for any other, and
 * the crowd's memories that a view may show, in the crowd's order, each with its score. Nothing is added to one for how it was found: there are no
 * roots to be near, and the last view's memories are among them only where the crowd still stands on them. */
export type FromCrowd = Readonly<{
  order: readonly Scored[];
  memories: ReadonlyMap<string, Scored>;
  lastView: ReadonlySet<string>;
}>;

/** `crowd`: the crowd's places, the most stood on first. A place the dreamer has since merged into another memory
 * stands for that memory, where the crowd does not stand higher on it already. */
export function fromCrowd(
  reads: Reads,
  asked: Asked,
  inView: InView,
  settings: RankSettings,
  standing: Pick<Standing, "usefulOf" | "dreamersChanges">,
  crowd: readonly string[],
): FromCrowd {
  const { memories, lastView, mayFind } = scored(reads, asked, inView, settings, standing);
  const mergedInto = new Map(
    rows<{ id: string; now: string }>(reads.db, "SELECT id, now FROM gone WHERE now IS NOT NULL").map(
      (row) => [row.id, row.now] as const,
    ),
  );
  const taken = new Set<string>();
  const order = crowd.flatMap((place) => {
    const id = mergedInto.get(place) ?? place;
    const one = mayFind(id) && !taken.has(id) ? memories.get(id) : undefined;
    if (one === undefined) {
      return [];
    }
    taken.add(id);
    return [one];
  });
  return { order, memories, lastView };
}

/** The memory the store holds for an id now: itself, the one the dreamer merged it into, or none (deleted, or never
 * held). */
function standingNow(db: Store, id: string): string | null {
  const gone = goneFromStore(db, id);
  const now = gone === null ? id : gone === "deleted" ? null : gone.mergedInto;
  return now !== null && rows(db, "SELECT 1 FROM memories WHERE id = ? AND visible = 1", now).length > 0 ? now : null;
}
