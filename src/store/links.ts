/**
 * A link, written as one row of `links`: what joins any entry or memory to any other. Learning and the dreamer both
 * write them here.
 *
 * What a link is, is its kind, and every kind says in one place (`KINDS`) whether the entry at one end resides in the
 * memory at the other, whether the curator may walk it, whether the thinker is drawn it, and whether it reads the same
 * from both ends. A kind not listed is refused.
 */

import { sortedJson } from "../lib/json.ts";
import type { Store } from "./store.ts";

export type End = "entry" | "memory";

type Properties = Readonly<{
  residence: boolean;
  walkable: boolean;
  drawn: boolean;
  /** it reads the same from both ends, so the two things have one between them, whichever way round it was written */
  bothWays: boolean;
}>;

const WALKED: Properties = { residence: false, walkable: true, drawn: false, bothWays: false };
const DRAWN: Properties = { ...WALKED, drawn: true };

/** An entry inside its memory: the one residence kind. */
export const HOLDS = "holds";
/** An experience and a source it opened; the experience before and after; a memory an experience added an entry to. */
export const OPENED = "opened";
export const NEXT = "next";
export const ADDED_TO = "added to";
/** An entry and the experience it was learned in. */
export const LEARNED_IN = "learned in";
/** An entry and what it came from: an entry or a memory, straight. */
export const CITES = "cites";
/** An entry and another it rests on. */
export const RESTS_ON = "rests on";
/** An entry the dreamer wrote and one it was written from. */
export const WRITTEN_FROM = "written from";
/** Two memories linked. */
export const LINKED_TO = "linked_to";
/** A grouping (a memory not visible) and a memory in it. */
export const GROUPED = "grouped";
/** An experience and what its work found helpful. */
export const HELPED = "helped";

/** The ties: how an entry stands to another entry, or to a memory as a whole. Each is said by the thing it runs from. */
const TIE_KINDS: Readonly<Record<string, Properties>> = {
  changed_by: DRAWN,
  corrected_by: DRAWN,
  settled_by: DRAWN,
  linked_from: DRAWN,
  exception_to: DRAWN,
  continues: DRAWN,
  differs: { ...DRAWN, bothWays: true },
  // (never drawn to the thinker: the dreamer's view alone draws it)
  adds_to: WALKED,
};
export const TIES: readonly string[] = Object.keys(TIE_KINDS);
/** SQL: the ties said by the thing that had it done to it ("E2 `changed_by` E1"), so the one that did it is at the
 * `to` end; of every other tie it is at the `from` end. */
export const DONE_BY_TO_SQL = "'changed_by', 'corrected_by', 'settled_by', 'linked_from'";
/** SQL: the ties, for `kind IN (...)`. */
export const TIES_SQL = TIES.map((kind) => `'${kind}'`).join(", ");

const KINDS: Readonly<Record<string, Properties>> = {
  ...TIE_KINDS,
  [HOLDS]: { ...WALKED, residence: true },
  [OPENED]: WALKED,
  [NEXT]: { ...WALKED, bothWays: true },
  [ADDED_TO]: WALKED,
  [LEARNED_IN]: WALKED,
  [CITES]: DRAWN,
  [RESTS_ON]: WALKED,
  [WRITTEN_FROM]: WALKED,
  [LINKED_TO]: { ...WALKED, bothWays: true },
  [GROUPED]: { ...WALKED, bothWays: true },
  [HELPED]: WALKED,
};

function propertiesOf(kind: string): Properties {
  const found = KINDS[kind];
  if (found === undefined) {
    throw new Error(`"${kind}" is no kind of link: say what it is in store/links.ts`);
  }
  return found;
}

export const isBothWays = (kind: string): boolean => propertiesOf(kind).bothWays;

type NewLink = Readonly<{
  id: string;
  kind: string;
  from: readonly [End, string];
  to: readonly [End, string];
  created_at: number;
  created_by: string;
  attributes?: Readonly<Record<string, unknown>>;
  original?: boolean; // a residence link's: the entry is one the memory began with (`residence.ts`)
}>;

/** A link, as one row of `links`. -> its id. */
export function writeLink(db: Store, link: NewLink): string {
  const kind = propertiesOf(link.kind);
  db.query(
    `INSERT INTO links (id, from_is, from_id, to_is, to_id, kind, directed, residence, walkable, drawn, created_at,
      created_by, attributes, original) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    link.id,
    link.from[0],
    link.from[1],
    link.to[0],
    link.to[1],
    link.kind,
    kind.bothWays ? 0 : 1,
    kind.residence ? 1 : 0,
    kind.walkable ? 1 : 0,
    kind.drawn ? 1 : 0,
    link.created_at,
    link.created_by,
    sortedJson(link.attributes ?? {}),
    link.original === true ? 1 : 0,
  );
  return link.id;
}

type Written = Readonly<{ id: string; from_id: string; to_id: string; forgetting: number | null }>;

/** The link of a kind from one thing to another, or either way round where the kind reads the same from both; one
 * everyone sees before one taken away. Null: there has been none. */
export function linkBetween(db: Store, kind: string, from: string, to: string): Written | null {
  return db
    .query<Written, [string, string, string, number]>(
      `SELECT id, from_id, to_id, forgetting
       FROM links
       WHERE kind = ?1
         AND ((from_id = ?2 AND to_id = ?3) OR (?4 AND from_id = ?3 AND to_id = ?2))
       ORDER BY forgetting IS NOT NULL, rowid
       LIMIT 1`,
    )
    .get(kind, from, to, isBothWays(kind) ? 1 : 0);
}

/** A link from one thing to another, made where there is none; one there already, or taken away, is left as it is.
 * `id` and `created_at` are asked for only where one is made. -> its id, and whether it was made now. */
export function link(
  db: Store,
  { id, created_at, ...o }: Omit<NewLink, "id" | "created_at"> & { id: () => string; created_at: () => number },
): { id: string; made: boolean } {
  const had = linkBetween(db, o.kind, o.from[1], o.to[1]);
  return had === null
    ? { id: writeLink(db, { ...o, id: id(), created_at: created_at() }), made: true }
    : { id: had.id, made: false };
}

/** One attribute of a link set (null: taken off), the rest as they were. */
export function setLinkAttribute(db: Store, id: string, name: string, value: string | number | null): void {
  if (value === null) {
    db.query("UPDATE links SET attributes = json_remove(attributes, ?) WHERE id = ?").run(`$.${name}`, id);
    return;
  }
  db.query("UPDATE links SET attributes = json_set(attributes, ?, ?) WHERE id = ?").run(`$.${name}`, value, id);
}

/** A link taken away: forgotten, so it shows up nowhere; never deleted. */
export function forgetLink(db: Store, id: string): void {
  setForgetting(db, id, 0);
}

/** How many of the dreamer's looks at a memory an entry forgotten there stays in the dreamer's sight with nothing
 * done to it, before it is lost for good. */
export const FORGET_LOOKS = 2;

/** Who still sees a link: null, everyone; 0, no one (taken away); for an entry's place in a memory, `FORGET_LOOKS`,
 * the dreamer alone, counting down from there. */
export function setForgetting(db: Store, id: string, forgetting: number | null): void {
  db.query("UPDATE links SET forgetting = ? WHERE id = ?").run(forgetting, id);
}
