/** A memory made, renamed or deleted. Several made one is `merge.ts`. */

import { forgetLink, LINKED_TO, linkBetween, NEXT, TIES, writeLink } from "../../store/links.ts";
import { attributesOf, regionNeighbourSql } from "../../store/rules.ts";
import { ADDED, DECIDED, DREAMER, LOGGED, type LookWriter, type Note, NotShown, Refused, rows } from "../writer.ts";
import { deleteIfUnreachable, dropSmells, removeMemories } from "./gone.ts";
import { entriesHeld, leaves, memoriesHolding, placesIn } from "./places.ts";

/** The kind of a memory made with none given. */
const MADE_KIND = "topic";

export type Making = Readonly<{ id: string; name: string; about: string; kind: string; reason: string; note: Note }>;

export function makeMemory(w: LookWriter, { id, name, about, kind, reason, note }: Making): void {
  w.db
    .query(
      "INSERT INTO memories (id, visible, experience, created_at, created_by, attributes) VALUES (?, 1, 0, ?, ?, ?)",
    )
    .run(id, w.clock(), DREAMER, JSON.stringify({ kind: kind || MADE_KIND, name, about }));
  w.event(LOGGED.memoryMade, ADDED, { memory: id }, { ...note, name, about, ...(kind === "" ? {} : { kind }), reason });
}

/** A memory's name changed, and what it is about and its kind where they are given. */
export function renameMemory(
  w: LookWriter,
  o: Readonly<{ memory: string; name: string; about: string | null; kind: string | null; reason: string; note: Note }>,
): void {
  const { memory, name } = o;
  const was = readMemory(w, memory);
  const about = o.about ?? was.about;
  w.touches([memory], [memory]);
  w.event(
    LOGGED.memoryRenamed,
    DECIDED,
    { memory },
    {
      ...o.note,
      was: was.name,
      name,
      was_about: was.about,
      about,
      ...(o.kind === null ? {} : { was_kind: was.kind, kind: o.kind }),
      reason: o.reason,
    },
  );
  const set = { name, ...(about === was.about ? {} : { about }), ...(o.kind === null ? {} : { kind: o.kind }) };
  w.db
    .query("UPDATE memories SET attributes = json_patch(attributes, ?) WHERE id = ?")
    .run(JSON.stringify(set), memory);
}

/**
 * A memory deleted: its entries taken out of it, and each that nothing leads to now deleted with it; its links taken
 * away; the regions either side of a region joined, and to each of them any merged memory that stood beside it.
 *
 * `shown`: the entries the look was shown it held. One more, there before the area's own changes (`before`), refuses it.
 */
export function deleteMemory(
  w: LookWriter,
  o: Readonly<{ memory: string; shown: readonly string[]; before: readonly string[]; reason: string; note: Note }>,
): void {
  const { memory, reason } = o;
  const added = entriesHeld(w.db, memory).filter((entry) => !o.shown.includes(entry) && o.before.includes(entry));
  if (added.length > 0) {
    throw new NotShown(memory, added);
  }
  const was = readMemory(w, memory);
  const note = { ...o.note, reason, deleted: memory };

  const places = placesIn(w.db, memory).filter((place) => place.held);
  for (const place of places) {
    leaves(w, place, reason, note);
  }
  const inNoMemory = places.filter((place) => memoriesHolding(w.db, place.entry).length === 0).length;

  const links = rows<{ id: string; kind: string }>(
    w.db,
    "SELECT id, kind FROM links WHERE forgetting IS NULL AND (from_id = ?1 OR to_id = ?1) ORDER BY rowid",
    memory,
  );
  const mergedBeside = was.region ? noRegionsBeside(w, memory) : [];
  for (const { id, kind } of links) {
    w.event(kind === LINKED_TO ? LOGGED.memoriesUnlinked : LOGGED.linkGone, DECIDED, { link: id }, { ...note, kind });
    forgetLink(w.db, id);
  }
  if (was.region && was.before !== null && was.after !== null) {
    joinRegions(w, was.before, was.after, note);
  }
  for (const merged of mergedBeside) {
    for (const region of [was.before, was.after].filter((one) => one !== null)) {
      joinRegions(w, merged, region, note);
    }
  }
  // (after its links: one of an entry's to the memory itself leads nowhere now)
  const deleted = places.filter((place) => deleteIfUnreachable(w, place.entry, note)).length;
  // (its own smells alone: a sniff of the region's that another memory or an entry carries stays)
  dropSmells(w, "memory_id", memory);
  w.touches([memory], []);
  w.event(
    LOGGED.memoryDeleted,
    DECIDED,
    { memory },
    {
      ...o.note,
      name: was.name,
      kind: was.kind,
      entries: places.length,
      in_no_memory: inNoMemory,
      entries_deleted: deleted,
      links: links.filter(({ kind }) => kind === LINKED_TO || TIES.includes(kind)).length,
      reason,
    },
  );
  removeMemories(w, [memory], null);
}

type Read = Readonly<{
  name: string;
  about: string;
  kind: string;
  metAs: string | null;
  /** whether it is a region, and the regions before and after it */
  region: boolean;
  before: string | null;
  after: string | null;
}>;

/** A memory as it stands, or the refusal that there is none. */
export function readMemory(w: LookWriter, id: string): Read {
  const [row] = rows<{
    attributes: string;
    met_as: string | null;
    region: number;
    before: string | null;
    after: string | null;
  }>(
    w.db,
    `SELECT m.attributes, m.met_as, m.experience AS region, ${regionNeighbourSql("m", "before")} AS before,
        ${regionNeighbourSql("m", "after")} AS after FROM memories m WHERE m.id = ?`,
    id,
  );
  if (row === undefined) {
    throw new Refused(`the store holds no memory ${id}`);
  }
  const said = new Map(attributesOf(row.attributes));
  return {
    name: said.get("name") ?? "",
    about: said.get("about") ?? "",
    kind: said.get("kind") ?? "",
    metAs: row.met_as,
    region: row.region === 1,
    before: row.before,
    after: row.after,
  };
}

/** The memories that are no region and are joined by `next` to a region: merged from ones that stood beside it. */
function noRegionsBeside(w: LookWriter, region: string): string[] {
  return rows<{ id: string }>(
    w.db,
    `SELECT m.id FROM links beside JOIN memories m ON m.id = iif(beside.from_id = ?1, beside.to_id, beside.from_id)
      WHERE (beside.from_id = ?1 OR beside.to_id = ?1) AND beside.kind = '${NEXT}' AND beside.forgetting IS NULL
        AND m.experience = 0 ORDER BY beside.rowid`,
    region,
  ).map((row) => row.id);
}

/** Two memories joined by `next`, unless they are: the regions either side of one gone, or a merged memory and the
 * region beside what it was made from. */
export function joinRegions(w: LookWriter, a: string, b: string, note: Note): void {
  if (a === b || linkBetween(w.db, NEXT, a, b)?.forgetting === null) {
    return;
  }
  const link = writeLink(w.db, {
    id: crypto.randomUUID(),
    kind: NEXT,
    from: ["memory", a],
    to: ["memory", b],
    created_at: w.clock(),
    created_by: DREAMER,
  });
  w.event(LOGGED.memoriesLinked, ADDED, { link }, { ...note, kind: NEXT });
}
