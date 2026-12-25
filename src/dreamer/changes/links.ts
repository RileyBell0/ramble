/** Two memories linked, or two entries tied, by the kinds the store keeps (`store/links.ts`), and either undone. */

import {
  forgetLink,
  LINKED_TO,
  linkBetween,
  RESTS_ON,
  setForgetting,
  setLinkAttribute,
  TIES_SQL,
  writeLink,
} from "../../store/links.ts";
import { inMemorySql } from "../../store/rules.ts";
import type { Store } from "../../store/store.ts";
import { ADDED, DECIDED, DREAMER, LOGGED, type LookWriter, type Note, Refused, rows } from "../writer.ts";
import { ALREADY, type Already, entryStands, memoriesHolding, memoryStands } from "./places.ts";

type Two = Readonly<{ from: string; to: string; reason: string; note: Note }>;

export function linkMemories(w: LookWriter, { from, to, reason, note }: Two): Already | undefined {
  for (const id of [from, to]) {
    if (!memoryStands(w.db, id)) {
      throw new Refused(`the store holds no memory ${id}`);
    }
  }
  if (from === to) {
    throw new Refused("a memory is not linked to itself");
  }
  const had = linkBetween(w.db, LINKED_TO, from, to);
  if (had?.forgetting === null) {
    return ALREADY;
  }
  if (had !== null) {
    setForgetting(w.db, had.id, null);
  }
  const link = had?.id ?? written(w, LINKED_TO, "memory", from, to);
  w.event(
    LOGGED.memoriesLinked,
    ADDED,
    { link },
    { ...note, kind: LINKED_TO, reason, ...(had === null ? {} : { revived: true }) },
  );
  return undefined;
}

/** Every link the dreamer or learning made between two memories, taken away. */
export function unlinkMemories(w: LookWriter, { from, to, reason, note }: Two): void {
  const links = standing(w.db, from, to, `kind = '${LINKED_TO}'`);
  if (links.length === 0) {
    throw new Refused("no link between the two memories", { is: "no link" });
  }
  for (const { id } of links) {
    w.event(LOGGED.memoriesUnlinked, DECIDED, { link: id }, { ...note, kind: LINKED_TO, reason });
    forgetLink(w.db, id);
  }
}

/** A tie as the store keeps it: said by the entry it runs from. */
export type Tie = Readonly<{ kind: string; from: string; to: string }>;

/** The ties that say which of two entries came after the other, and the end the later one is at. */
const LATER: Readonly<Record<string, "from" | "to">> = { changed_by: "to", settled_by: "to", continues: "from" };
const laterOf = (tie: Tie): string | null => {
  const end = LATER[tie.kind];
  return end === undefined ? null : tie[end];
};

/** One entry tied to another. Tied so already, or by a tie that puts the two in the other order: that one is given. */
export function tieEntries(
  w: LookWriter,
  { kind, how = "", from, to, reason, note }: Two & Readonly<{ kind: string; how?: string }>,
): (Already & Readonly<{ tie: Tie }>) | undefined {
  for (const id of [from, to]) {
    if (!entryStands(w.db, id)) {
      throw new Refused(`the store holds no entry ${id}`);
    }
  }
  if (from === to) {
    throw new Refused("an entry is not tied to itself");
  }
  const had = linkBetween(w.db, kind, from, to);
  const later = laterOf({ kind, from, to });
  const there =
    had?.forgetting === null
      ? { kind, from: had.from_id, to: had.to_id }
      : later === null
        ? undefined
        : standing(w.db, from, to, `kind IN (${TIES_SQL})`).find((tie) => ![null, later].includes(laterOf(tie)));
  if (there !== undefined) {
    return { already: true, tie: there };
  }
  if (had !== null) {
    setForgetting(w.db, had.id, null);
    if (how !== "") {
      setLinkAttribute(w.db, had.id, "how", how);
    }
  }
  touchesBoth(w, from, to);
  const relation = had?.id ?? written(w, kind, "entry", from, to, how === "" ? {} : { how });
  w.event(
    had === null ? LOGGED.entriesTied : LOGGED.entriesTiedAgain,
    ADDED,
    { entry: from },
    { ...note, relation, kind, other: to, reason },
  );
  return undefined;
}

/** Every tie between two entries taken away, and the mark on one that repeats the other (`repeat_of`). */
export function untieEntries(w: LookWriter, { from, to, reason, note }: Two): void {
  const ties = standing(w.db, from, to, `kind IN (${TIES_SQL})`);
  const repeats = rows<{ id: string; memory: string; entry: string; was: string }>(
    w.db,
    `SELECT place.id, place.from_id AS memory, place.to_id AS entry, json_extract(place.attributes, '$.repeat_of') AS was
      FROM links place WHERE place.residence = 1 AND ${inMemorySql("place")}
        AND ((place.to_id = ?1 AND json_extract(place.attributes, '$.repeat_of') = ?2)
          OR (place.to_id = ?2 AND json_extract(place.attributes, '$.repeat_of') = ?1)) ORDER BY place.rowid`,
    from,
    to,
  );
  if (ties.length === 0 && repeats.length === 0) {
    throw standing(w.db, from, to, `kind = '${RESTS_ON}'`).length > 0
      ? new Refused("one rests on the other, which is not taken off")
      : new Refused("no link between the two entries", { is: "no link" });
  }
  touchesBoth(w, from, to);
  for (const { id, ...tie } of ties) {
    w.event(
      LOGGED.entriesUntied,
      DECIDED,
      { entry: tie.from },
      { ...note, relation: id, kind: tie.kind, other: tie.to, reason },
    );
    forgetLink(w.db, id);
  }
  for (const { id, memory, entry, was } of repeats) {
    w.event(LOGGED.repeatMark, ADDED, { link: id }, { ...note, memory, line: entry, repeat_of: "", was, reason });
    setLinkAttribute(w.db, id, "repeat_of", null);
  }
}

/** An entry is given with its ties, so the memories that hold either of two tied read otherwise. */
const touchesBoth = (w: LookWriter, a: string, b: string): void =>
  w.touches([a, b], [...memoriesHolding(w.db, a), ...memoriesHolding(w.db, b)]);

/** The links everyone sees between two things, either way round, of the kinds `which` says. */
function standing(db: Store, a: string, b: string, which: string): (Tie & Readonly<{ id: string }>)[] {
  return rows(
    db,
    `SELECT id, kind, from_id AS "from", to_id AS "to" FROM links WHERE forgetting IS NULL AND ${which}
      AND ((from_id = ?1 AND to_id = ?2) OR (from_id = ?2 AND to_id = ?1)) ORDER BY rowid`,
    a,
    b,
  );
}

const written = (w: LookWriter, kind: string, is: "memory" | "entry", from: string, to: string, attributes = {}) =>
  writeLink(w.db, {
    id: crypto.randomUUID(),
    kind,
    from: [is, from],
    to: [is, to],
    created_at: w.clock(),
    created_by: DREAMER,
    attributes,
  });
