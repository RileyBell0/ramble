/**
 * Everything learning's steps said of a region, settled into the rows to write: handles become ids,
 * new things get their ids, and each thing said becomes a memory, an entry or a link (`plan.ts`). Every decision of a
 * region's learning is made here. It reads the store and writes nothing.
 *
 * In the order it goes: the memories (the experience's own, a new source's with its first look, an offshoot's); what the
 * work said again; the entries, with where each resides and what it rests on; Link's ties; what Reinforce found
 * helpful, and its groups.
 */

import { fileName, normPath } from "../shared/source-is.ts";
import { ADDED_TO, CITES, GROUPED, HELPED, HOLDS, LEARNED_IN, NEXT, OPENED } from "../store/links.ts";
import { EXPERIENCE, FILE, GROUPING, memoryOfSource, metAs } from "../store/rules.ts";
import type { Store } from "../store/store.ts";
import { type Filed, type FiledEntry, handleOf, isGeneral } from "./filed.ts";
import { firstLookRows } from "./first-look-rows.ts";
import type { Learned, Region } from "./learned.ts";
import type { Linked } from "./link.ts";
import { type SourceMet, sourceMet } from "./met.ts";
import type { Copied, End, NewEntry, NewLink, NewMemory, Plan } from "./plan.ts";
import type { Reinforced } from "./reinforce.ts";

/** How near two experiences are, in experiences, for an entry to be kept in only one of them: as far back as the
 * recent history shows, since any two of those are drawn together. */
const NEAR_EXPERIENCES = 5;

/** Who made a row: plain code; the learner (what the filing step filed); Link; Reinforce. */
const CODE = "code";
const LEARNER = "learner";
const LINK = "link";
const REINFORCE = "reinforce";

/** Link's words that put the entry into the memory they name as a whole. */
const FILES_IT: ReadonlySet<string> = new Set(["append", "settles", "continues"]);

/** The id a new row is given, by what the row is for. */
export type NewId = (key: string) => string;

/** Some of the rows to make. */
type Rows = Readonly<{
  memories?: readonly NewMemory[];
  entries?: readonly NewEntry[];
  links?: readonly NewLink[];
  looked?: readonly Copied[];
}>;

/** What every part of the resolving reads: the region, the store as it stands, and what the handles stand for in it. */
type Here = Readonly<{
  region: Region;
  store: Store;
  newId: NewId;
  /** the memory of each source the work met, by the name it is kept under */
  met: ReadonlyMap<string, string>;
  /** what a handle stands for now, in the store or among the rows being made; null: nothing there */
  named: (handle: string) => End | null;
}>;

/**
 * `newId`: the id a new row is given, by what the row is for. A region learned beside others is resolved twice, once
 * as filed (for the next region to be shown) and once whole; given the same `newId` both times, both name the same
 * rows the same.
 */
export function resolve(
  { region, filed, linked, reinforced }: Learned,
  store: Store,
  newId: NewId = () => crypto.randomUUID(),
): Plan {
  const met = new Map(
    region.sources.map((source) => {
      const name = keptName(source);
      return [name, memoryOfSource(store, name) ?? newId(`memory of ${name}`)];
    }),
  );
  const here: Here = { region, store, newId, met, named: naming(region, filed, store, newId, met) };

  const repeats = repeatsIn(linked, here);
  const helped = helpedBy(reinforced, here);
  const groups = groupsIn(reinforced, here);
  const rows: Rows[] = [
    experienceOf(region),
    ...sourcesMet(here),
    offshootsOf(filed, here),
    { links: repeats.links },
    ...filed.entries.map((one) => entryOf(one, repeats.keptOutOf.get(one.handle) ?? new Set(), here)),
    ...linked.map((one) => tieOf(one, here)),
    { links: helped },
    ...groups,
    afterTheLast(here),
  ];
  const memories = rows.flatMap((one) => one.memories ?? []);
  const entries = rows.flatMap((one) => one.entries ?? []);
  const links = rows.flatMap((one) => one.links ?? []);

  const own = filed.entries.map((one) => ({ entry: newId(`entry ${one.handle}`), at: one.at }));
  return {
    memories,
    entries,
    links: [...links, ...addedTo(links, new Set(own.map((one) => one.entry)), region.id)],
    repeats: repeats.of,
    smells: {
      region: region.id,
      learned: own,
      kept: helped.map((one) => one.to),
      linked: groups.flatMap((group) => group.links.filter((one) => one.kind !== LEARNED_IN).map((one) => one.to)),
      met: [...met.values()],
      looked: rows.flatMap((one) => one.looked ?? []),
    },
  };
}

/** What each handle the steps were shown, or gave, stands for in the store as it is now: a memory merged into another
 * since is that other, and what was deleted since is nothing. */
function naming(
  region: Region,
  filed: Filed,
  store: Store,
  newId: NewId,
  met: ReadonlyMap<string, string>,
): Here["named"] {
  const made = new Map<string, End>([
    ...filed.entries.map((one): [string, End] => [one.handle, { entry: newId(`entry ${one.handle}`) }]),
    ...filed.offshoots.map((one): [string, End] => [one.handle, { memory: newId(`offshoot ${one.handle}`) }]),
    [region.view.region, { memory: region.id }],
  ]);
  return (written) => {
    const handle = handleOf(written);
    const shown = region.view.handles.get(handle) ?? null;
    if (made.has(handle) || shown === null) {
      return made.get(handle) ?? null;
    }
    if ("entry" in shown) {
      return isEntry(store, shown.entry) ? { entry: shown.entry } : null;
    }
    const memory =
      "memory" in shown
        ? memoryNow(store, shown.memory)
        : (met.get(shown.source) ?? memoryOfSource(store, shown.source));
    return memory === null ? null : { memory };
  };
}

/** The ids of the memories these handles name, each once, but the region's own. */
function otherMemories(handles: readonly string[], { region, named }: Here): Set<string> {
  const ends = handles.map(named);
  const memories = new Set(ends.flatMap((end) => (end !== null && "memory" in end ? [end.memory] : [])));
  memories.delete(region.id);
  return memories;
}

/** The experience: the region's own memory. */
function experienceOf({ id, number, started, ended }: Region): Rows {
  return {
    memories: [
      {
        id,
        visible: true,
        experience: { number, started, ended },
        sourceKey: null,
        attributes: { kind: EXPERIENCE },
        summary: null,
        createdBy: CODE,
      },
    ],
  };
}

/** Each source the region's work met: its memory, made where it has none, opened by the experience; and its first look,
 * where its memory holds nothing yet. */
function sourcesMet({ region, store, newId, met }: Here): Rows[] {
  return region.sources.map((source) => {
    const name = keptName(source);
    const memory = met.get(name) ?? "";
    const isNew = memoryOfSource(store, name) === null;
    const look = region.looks.find((one) => one.kept !== null && sourceMet(one.source).key === source.key);
    const first =
      look !== undefined && (isNew || !holdsAnything(store, memory))
        ? firstLookRows(look, memory, (key) => newId(`first look of ${name}: ${key}`))
        : { entries: [], links: [], looked: [] };
    return {
      memories: isNew ? [sourceMemory(memory, source, name, look?.kept?.description?.identifiedBy ?? {})] : [],
      entries: first.entries,
      looked: first.looked,
      links: [{ from: { memory: region.id }, kind: OPENED, to: { memory }, createdBy: CODE }, ...first.links],
    };
  });
}

/** The memories the filing step began, each linked to the experience and to what it came from. */
function offshootsOf({ offshoots }: Filed, here: Here): Rows {
  const idOf = (handle: string): string => here.newId(`offshoot ${handle}`);
  return {
    memories: offshoots.map((one) => ({
      id: idOf(one.handle),
      visible: true,
      experience: null,
      sourceKey: null,
      attributes: { kind: one.kind, name: one.name, ...one.attributes },
      summary: null,
      createdBy: LEARNER,
    })),
    links: offshoots.flatMap((one) =>
      [here.region.id, ...otherMemories(one.from, here)].map((memory) => ({
        from: { memory: idOf(one.handle) },
        kind: "linked_to",
        to: { memory },
        createdBy: LEARNER,
      })),
    ),
  };
}

/**
 * What the work said again (Link's `echo` of an entry): counted on the entry it repeats (`of`), and the new entry kept
 * out of the memory that one was shown in, by the new entry's handle (`keptOutOf`). The experience is linked to that
 * memory instead, so a walk still crosses from where the thing came up again to where it is kept.
 */
function repeatsIn(linked: readonly Linked[], { region, store, named }: Here) {
  const of: string[] = [];
  const keptOutOf = new Map<string, Set<string>>();
  const links: NewLink[] = [];
  for (const { entry, as, to } of linked) {
    const older = named(to);
    if (as !== "echo" || older === null || !("entry" in older)) {
      continue;
    }
    const shown = region.view.handles.get(to) ?? null;
    // (one of the region's own entries was shown in no memory yet: it is the experience's)
    const memory = shown !== null && "entry" in shown ? memoryNow(store, shown.shownIn) : region.id;
    if (memory === null) {
      continue;
    }
    of.push(older.entry);
    keptOutOf.set(entry, (keptOutOf.get(entry) ?? new Set()).add(memory));
    if (memory !== region.id) {
      links.push({ from: { memory: region.id }, kind: "linked_to", to: { memory }, createdBy: LINK });
    }
  }
  return { of, keptOutOf, links };
}

/**
 * An entry as filed: learned in the experience and one of those it began with; residing too in every memory the filing
 * step named for it; and citing what it rests on, with the words quoted. `keptOutOf`: the memories that said it already.
 */
function entryOf(one: FiledEntry, keptOutOf: ReadonlySet<string>, here: Here): Rows {
  const { region, store, newId, named } = here;
  const entry = newId(`entry ${one.handle}`);
  const links: NewLink[] = [{ from: { entry }, kind: LEARNED_IN, to: { memory: region.id }, createdBy: LEARNER }];
  if (!keptOutOf.has(region.id)) {
    links.push({ from: { memory: region.id }, kind: HOLDS, to: { entry }, createdBy: LEARNER, original: true });
  }
  for (const memory of otherMemories(one.residesIn, here)) {
    // (an experience near this one is shown with it, so an entry in both would only say itself twice)
    if (!keptOutOf.has(memory) && !nearExperience(store, memory, region.number)) {
      // (one of those the memory began with only where that memory was still in sight as recent)
      const original = region.recent.has(memory);
      links.push({ from: { memory }, kind: HOLDS, to: { entry }, createdBy: LEARNER, original });
    }
  }

  const quoted = new Map<string, { to: End; rows: { quote: string }[] }>();
  for (const { on, words } of one.restsOn) {
    const to = named(on);
    if (to !== null) {
      const { rows } = getOrAdd(quoted, JSON.stringify(to), { to, rows: [] });
      rows.push(...(words.length === 0 ? [] : [{ quote: words.join("\n") }]));
    }
  }
  for (const { to, rows } of quoted.values()) {
    const attributes = { rows: rows.length === 0 ? [{}] : rows };
    links.push({ from: { entry }, kind: CITES, to, createdBy: LEARNER, attributes });
  }

  return {
    entries: [
      {
        id: entry,
        words: one.words,
        learnedAt: region.started,
        attributes: one.kind === null ? {} : { kind: one.kind },
        fromGeneralKnowledge: one.restsOn.some(({ on }) => isGeneral(on)),
        about: one.about
          .map(({ name, kind }) => ({ name: name.trim(), kind: kind.trim() }))
          .filter(({ name }) => name !== ""),
        createdBy: LEARNER,
      },
    ],
    links,
  };
}

/** How an entry stands to what memory already held, as Link said it: its place in a memory as a whole, where Link's
 * word files it there; and a tie, from whichever of the two says it. */
function tieOf(one: Linked, { region, store, newId, named }: Here): Rows {
  const entry = { entry: newId(`entry ${one.entry}`) };
  const other = named(one.to);
  if (other === null || ("memory" in other && other.memory === region.id)) {
    return {};
  }
  const links: NewLink[] = [];
  if ("memory" in other && FILES_IT.has(one.as) && !nearExperience(store, other.memory, region.number)) {
    const original = region.recent.has(other.memory);
    links.push({ from: other, kind: HOLDS, to: entry, createdBy: LINK, original });
  }
  const tie = tieSaid(one);
  // (an append to a memory as a whole is only the filing)
  if (tie !== null && !("memory" in other && one.as === "append")) {
    const [from, to] = tie.by === "the entry" ? [entry, other] : [other, entry];
    links.push({ from, kind: tie.kind, to, createdBy: LINK });
  }
  return { links };
}

/**
 * The tie Link's word makes, and which of the two says it. A tie is said by the thing it was done to, so what was
 * changed or settled says so of what changed or settled it; what carries on from another, is an exception to it, adds
 * to it or differs from it says so itself. Null: a word that ties nothing.
 */
function tieSaid({ as, entryIsGeneral }: Linked): { kind: string; by: "the entry" | "the other" } | null {
  switch (as) {
    case "append":
      return { kind: "adds_to", by: "the entry" };
    case "changed":
      return { kind: "changed_by", by: "the other" };
    case "changed_by":
      return { kind: "changed_by", by: "the entry" };
    case "settles":
      return { kind: "settled_by", by: "the other" };
    case "continues":
      return { kind: "continues", by: "the entry" };
    case "differs":
      return { kind: "differs", by: "the entry" };
    case "exception":
      return { kind: "exception_to", by: entryIsGeneral ? "the other" : "the entry" };
    case "echo":
    case "other":
      return null;
  }
}

/** Each thing of memory Reinforce found the work helped by, linked from the experience with why. */
function helpedBy({ kept }: Reinforced, { region, named }: Here): NewLink[] {
  const links = new Map<string, NewLink>();
  for (const { handle, why, rated, ratedWhy } of kept) {
    const to = named(handle);
    if (to !== null && !("memory" in to && to.memory === region.id)) {
      const attributes = { handle, why, rated, rated_why: ratedWhy };
      getOrAdd(links, JSON.stringify(to), {
        from: { memory: region.id },
        kind: HELPED,
        to,
        createdBy: REINFORCE,
        attributes,
      });
    }
  }
  return [...links.values()];
}

/** Each group of two or more things Reinforce said go together: a memory never shown, whose summary is why. */
function groupsIn({ groups }: Reinforced, { region, newId, named }: Here) {
  return groups.flatMap(({ handles, how }, at) => {
    const members = new Map<string, { end: End; handle: string }>();
    for (const handle of handles) {
      const end = named(handle);
      if (end !== null) {
        getOrAdd(members, JSON.stringify(end), { end, handle });
      }
    }
    if (members.size < 2) {
      return [];
    }
    // (by its place, since two may come to the same members: what is not in the store yet is in neither)
    const id = newId(`grouping ${at}`);
    const memory: NewMemory = {
      id,
      visible: false,
      experience: null,
      sourceKey: null,
      attributes: { kind: GROUPING },
      summary: how,
      createdBy: REINFORCE,
    };
    const links: NewLink[] = [
      { from: { memory: id }, kind: LEARNED_IN, to: { memory: region.id }, createdBy: REINFORCE },
      ...[...members.values()].map(({ end, handle }) => ({
        from: { memory: id },
        kind: "entry" in end ? HOLDS : GROUPED,
        to: end,
        createdBy: REINFORCE,
        attributes: { handle },
      })),
    ];
    return [{ memories: [memory], links }];
  });
}

/** The experience's place among the experiences: after the one before it. */
function afterTheLast({ region, store }: Here): Rows {
  const before = experienceBefore(store, region.number);
  return before === null || before === region.id
    ? {}
    : { links: [{ from: { memory: before }, kind: NEXT, to: { memory: region.id }, createdBy: CODE }] };
}

/** The experience added to each memory these links put one of its entries in. */
function addedTo(links: readonly NewLink[], entries: ReadonlySet<string>, experience: string): NewLink[] {
  const memories = new Set(
    links.flatMap(({ kind, from, to }) =>
      kind === HOLDS && "memory" in from && "entry" in to && entries.has(to.entry) ? [from.memory] : [],
    ),
  );
  memories.delete(experience);
  return [...memories].map((memory) => ({
    from: { memory: experience },
    kind: ADDED_TO,
    to: { memory },
    createdBy: CODE,
  }));
}

/** The name a source's memory is kept under. */
const keptName = (source: SourceMet): string => metAs(source.node.kind, source.node.value);

/** What a map holds under a key, or `value`, put there. */
function getOrAdd<T>(map: Map<string, T>, key: string, value: T): T {
  const had = map.get(key);
  if (had !== undefined) {
    return had;
  }
  map.set(key, value);
  return value;
}

/** The experience just before region number `region`; null: none. */
function experienceBefore(store: Store, region: number): string | null {
  const row = store
    .query<{ id: string }, [number]>(
      `SELECT id
       FROM memories
       WHERE experience = 1
         AND region_number < ?
       ORDER BY region_number DESC
       LIMIT 1`,
    )
    .get(region);
  return row?.id ?? null;
}

/** Whether the store holds this entry. */
function isEntry(store: Store, id: string): boolean {
  return store.query("SELECT 1 FROM entries WHERE id = ?").get(id) !== null;
}

/** A memory as it stands now: itself, or the memory it was merged into since it was shown; null: deleted. */
function memoryNow(store: Store, memory: string): string | null {
  const row = store
    .query<{ id: string | null }, [string, string]>(
      `SELECT
         COALESCE(
           (SELECT id FROM memories WHERE id = ?),
           (SELECT now FROM gone WHERE id = ?)
         ) AS id`,
    )
    .get(memory, memory);
  return row?.id ?? null;
}

/** Whether a memory is an experience's, within `NEAR_EXPERIENCES` experiences of region number `region`. */
function nearExperience(store: Store, memory: string, region: number): boolean {
  const row = store
    .query<{ apart: number }, [number, number, string]>(
      `SELECT
         (SELECT count(*) FROM memories m
          WHERE m.experience = 1
            AND m.region_number > min(near.region_number, ?)
            AND m.region_number <= max(near.region_number, ?)) AS apart
       FROM memories near
       WHERE near.id = ?
         AND near.experience = 1`,
    )
    .get(region, region, memory);
  return row !== null && row.apart <= NEAR_EXPERIENCES;
}

/** Whether a memory holds any entry that is in it for everyone. */
function holdsAnything(store: Store, memory: string): boolean {
  return (
    store
      .query("SELECT 1 FROM v_entries_in_memories WHERE memory_id = ? AND forgetting IS NULL LIMIT 1")
      .get(memory) !== null
  );
}

/**
 * A new source's memory, as its first look named it. Its attributes: its kind, the one code worked out unless the look
 * gave another; a file's path; every other name the look gave to identify it; a name where the look gave one that is
 * not what it is kept as; and what it is about (a file's: its name with no path, where the look gave none).
 */
function sourceMemory(
  id: string,
  source: SourceMet,
  sourceKey: string,
  given: Readonly<Record<string, string>>,
): NewMemory {
  const { kind, name, about, path, ...others } = given;
  const file = source.kind === FILE;
  const title = file && path !== undefined ? normPath(path) || source.key : source.key;
  const aboutFile = file && fileName(title) !== "" ? fileName(title) : undefined;
  const attributes: Record<string, string> = {
    kind: kind ?? source.kind,
    ...(file ? { path: title } : path === undefined ? {} : { path }),
    ...Object.fromEntries(Object.entries(others).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    ...(name === undefined || name === title ? {} : { name }),
    ...((about ?? aboutFile) === undefined ? {} : { about: about ?? aboutFile ?? "" }),
  };
  return { id, visible: true, experience: null, sourceKey, attributes, summary: null, createdBy: CODE };
}
