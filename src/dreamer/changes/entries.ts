/** An entry's words changed; or entries written from others: in place of them (a split, a collapse), or as their gist. */

import { sortedJson } from "../../lib/json.ts";
import { CITES, type End, forgetLink, RESTS_ON, TIES_SQL, WRITTEN_FROM, writeLink } from "../../store/links.ts";
import { entryKindSql, FORGOTTEN, GENERAL, lineRegionTimeSql } from "../../store/rules.ts";
import type { Store } from "../../store/store.ts";
import { DECIDED, DREAMER, LOGGED, type LookWriter, listed, type Note, Refused, rows } from "../writer.ts";
import { deleteIfUnreachable } from "./gone.ts";
import { tieEntries } from "./links.ts";
import { leaves, markPlace, memoriesHolding, placeHeld, putIn } from "./places.ts";

/** An entry's words, and its kind where one is given, changed wherever it is held. */
export function changeEntry(
  w: LookWriter,
  o: Readonly<{ entry: string; text: string; kind: string | null; reason: string; note: Note }>,
): void {
  const was = readEntry(w.db, o.entry);
  const kind = o.kind ?? was.kind;
  if (was.text === o.text && was.kind === kind) {
    return;
  }
  w.touches([o.entry], memoriesHolding(w.db, o.entry));
  w.event(
    LOGGED.entryChanged,
    DECIDED,
    { entry: o.entry },
    { ...o.note, act: "change", was, text: o.text, kind, reason: o.reason },
  );
  w.db
    .query("UPDATE entries SET words = ?, attributes = json_set(attributes, '$.kind', ?) WHERE id = ?")
    .run(o.text, kind, o.entry);
}

/** An entry to write. `kind` null: the one its originals share. */
type New = Readonly<{ id: string; text: string; kind: string | null; note: Note }>;
type From = Readonly<{ from: readonly string[]; memory: string; reason: string }>;

/**
 * Entries written to stand in place of others in one memory. Every other memory that holds one of the others keeps it
 * as it was; one that no memory holds after it is deleted, unless something still leads to it.
 */
export function replaceEntries(
  w: LookWriter,
  o: From & Readonly<{ by: "split" | "collapse"; parts: readonly New[]; note: Note }>,
): void {
  const places = o.from.map((entry) => placeHeld(w.db, o.memory, entry));
  const ids = o.parts.map((part) => part.id);
  for (const part of o.parts) {
    write(w, part, { ...o, by: o.by, dated: "as the newest of them", takesTheirPlace: true });
    if (places.every((place) => place.forgotten)) {
      const note = { ...part.note, written: part.id, act: o.by, from: o.from, carried: true };
      markPlace(w, placeHeld(w.db, o.memory, part.id), FORGOTTEN, o.reason, note);
    }
  }
  for (const place of places) {
    leaves(w, place, o.reason, { written: ids, act: o.by });
  }
  for (const entry of o.from.filter((one) => memoriesHolding(w.db, one).length === 0)) {
    const note = { ...o.note, act: o.by, reason: o.reason };
    for (const id of ids) {
      dropTiesSaidTwice(w, entry, id, { ...note, written: id });
    }
    deleteIfUnreachable(w, entry, { ...note, written: ids });
  }
}

/** One entry that says what several come to, in one memory; they stay there, forgotten. */
export function gistEntries(w: LookWriter, o: From & Readonly<{ gist: New; dated: Dated; note: Note }>): void {
  const places = o.from.map((entry) => placeHeld(w.db, o.memory, entry));
  write(w, o.gist, { ...o, by: "gist", takesTheirPlace: false });
  for (const place of places) {
    markPlace(w, place, FORGOTTEN, o.reason, { ...o.note, gist: o.gist.id });
  }
}

type Dated = "now" | "as the newest of them";

/** An entry written from others and put in their memory, with what they had: their smells, what they cite, what they
 * rest on, their ties, and, where it takes their place, how often they were met again. */
function write(
  w: LookWriter,
  entry: New,
  o: From & Readonly<{ by: string; dated: Dated; takesTheirPlace: boolean }>,
): void {
  const { id, text } = entry;
  const [from, inFrom, at] = [o.from, listed(o.from), w.clock()];
  if (from.length === 0) {
    throw new Refused("an entry is written from one or several: none was named");
  }
  const kinds = [...new Set(from.map((one) => readEntry(w.db, one).kind))];
  const kind = entry.kind ?? (kinds.length === 1 ? (kinds[0] ?? "") : "");
  const [newest] = rows<{ at: number }>(
    w.db,
    `SELECT max(${lineRegionTimeSql("e")}) AS at FROM entries e WHERE e.id IN ${inFrom}`,
    ...from,
  );
  const repeated = o.takesTheirPlace ? timesRepeated(w.db, from) : 0;
  w.db
    .query("INSERT INTO entries (id, words, learned_at, created_by, attributes) VALUES (?, ?, ?, ?, ?)")
    .run(
      id,
      text,
      o.dated === "now" ? at : (newest?.at ?? at),
      DREAMER,
      JSON.stringify(repeated > 0 ? { kind, repeated } : { kind }),
    );
  w.db
    .query(
      `INSERT INTO smells (sniff_id, memory_id, entry_id, how, created_at)
        SELECT sniff_id, NULL, ?, min(how), min(created_at) FROM smells
        WHERE entry_id IN ${inFrom} GROUP BY sniff_id ORDER BY min(id)`,
    )
    .run(id, ...from);
  w.event(
    LOGGED.entryWritten,
    DECIDED,
    { entry: id },
    { ...entry.note, act: o.by, from, text, kind, memories: [o.memory], reason: o.reason },
  );

  const leads = (kind: string, to: readonly [End, string], by: string, attributes: Note = {}): void => {
    writeLink(w.db, {
      id: crypto.randomUUID(),
      kind,
      from: ["entry", id],
      to,
      created_at: at,
      created_by: by,
      attributes,
    });
  };
  for (const one of from) {
    leads(WRITTEN_FROM, ["entry", one], DREAMER);
  }
  for (const { to, by, quotes } of citedBy(w.db, from)) {
    leads(CITES, to, by, { rows: quotes });
  }
  if (
    rows(
      w.db,
      `SELECT 1 FROM entries WHERE id IN ${inFrom} AND json_extract(attributes, '$.${GENERAL}') IS NOT NULL`,
      ...from,
    ).length > 0
  ) {
    w.db
      .query(`UPDATE entries SET attributes = json_set(attributes, '$.${GENERAL}', json('true')) WHERE id = ?`)
      .run(id);
  }
  for (const { to, attributes } of restedOnBy(w.db, from)) {
    leads(RESTS_ON, ["entry", to], DREAMER, attributes);
  }
  for (const tie of tiesOf(w.db, from)) {
    const [a, b] = [from.includes(tie.from) ? id : tie.from, from.includes(tie.to) ? id : tie.to];
    if (a !== b) {
      tieEntries(w, { ...tie, from: a, to: b, reason: o.reason, note: { written: id, taken_over: true } });
    }
  }
  putIn(w, { entry: id, memory: o.memory, reason: o.reason, note: { ...entry.note, written: id } });
}

function readEntry(db: Store, id: string): { text: string; kind: string } {
  const [entry] = rows<{ text: string; kind: string }>(
    db,
    `SELECT words AS text, COALESCE(${entryKindSql("entries")}, '') AS kind FROM entries WHERE id = ?`,
    id,
  );
  if (entry === undefined) {
    throw new Refused(`the store holds no entry ${id}`);
  }
  return entry;
}

/** How often these entries were met again: the count on each, and any `repeat_of` marks naming them. */
function timesRepeated(db: Store, entries: readonly string[]): number {
  const [found] = rows<{ n: number }>(
    db,
    `SELECT COALESCE((SELECT sum(json_extract(attributes, '$.repeated')) FROM entries WHERE id IN ${listed(entries)}), 0)
        + (SELECT count(*) FROM links WHERE residence = 1
            AND json_extract(attributes, '$.repeat_of') IN ${listed(entries)}) AS n`,
    ...entries,
    ...entries,
  );
  return found?.n ?? 0;
}

/** What these entries cite, each thing once, with every different thing quoted of it. */
function citedBy(
  db: Store,
  entries: readonly string[],
): { to: readonly [End, string]; by: string; quotes: unknown[] }[] {
  const found = new Map<string, { to: readonly [End, string]; by: string; quotes: Map<string, unknown> }>();
  for (const one of rows<{ is: End; id: string; by: string; quotes: string }>(
    db,
    `SELECT to_is AS "is", to_id AS id, created_by AS by, COALESCE(json_extract(attributes, '$.rows'), '[]') AS quotes
      FROM links WHERE from_id IN ${listed(entries)} AND kind = '${CITES}' AND forgetting IS NULL ORDER BY rowid`,
    ...entries,
  )) {
    const thing = found.get(one.id) ?? { to: [one.is, one.id] as const, by: one.by, quotes: new Map() };
    found.set(one.id, thing);
    const quotes = JSON.parse(one.quotes) as unknown[]; // cast: the store keeps a list
    for (const quote of quotes) {
      // cast: `rows` is a list
      thing.quotes.set(sortedJson(quote), quote);
    }
  }
  return [...found.values()].map((one) => ({ ...one, quotes: [...one.quotes.values()] }));
}

/** What these entries rest on beyond each other, each thing once for each way it is rested on. */
function restedOnBy(db: Store, entries: readonly string[]): { to: string; attributes: Note }[] {
  return rows<{ to: string; attributes: string }>(
    db,
    `SELECT to_id AS "to", attributes, min(rowid) FROM links
      WHERE kind = '${RESTS_ON}' AND forgetting IS NULL
        AND from_id IN ${listed(entries)} AND to_id NOT IN ${listed(entries)}
      GROUP BY to_id, COALESCE(json_extract(attributes, '$.how'), '')`,
    ...entries,
    ...entries,
  ).map((one) => ({ to: one.to, attributes: JSON.parse(one.attributes) as Note })); // cast: a link's attributes are an object
}

/** The ties of these entries to other entries. */
function tiesOf(db: Store, entries: readonly string[]): { kind: string; how: string; from: string; to: string }[] {
  return rows(
    db,
    `SELECT kind, COALESCE(json_extract(attributes, '$.how'), '') AS how, from_id AS "from", to_id AS "to" FROM links
      WHERE forgetting IS NULL AND from_is = 'entry' AND to_is = 'entry' AND kind IN (${TIES_SQL})
        AND (from_id IN ${listed(entries)} OR to_id IN ${listed(entries)}) ORDER BY rowid`,
    ...entries,
    ...entries,
  );
}

/** The links of an entry no memory holds that the entry written from it has too, taken away: each is said once, by the
 * entry that can be shown. */
function dropTiesSaidTwice(w: LookWriter, entry: string, written: string, note: Note): void {
  const said = rows<{ id: string; kind: string }>(
    w.db,
    `WITH ends AS (SELECT id, kind, rowid AS made, from_id AS mine, to_id AS other FROM links WHERE from_id IN (?1, ?2) AND residence = 0 AND forgetting IS NULL
        UNION ALL SELECT id, kind, rowid, to_id, from_id FROM links WHERE to_id IN (?1, ?2) AND residence = 0 AND forgetting IS NULL)
      SELECT id, kind FROM ends old WHERE mine = ?1 AND kind <> '${WRITTEN_FROM}'
        AND EXISTS (SELECT 1 FROM ends new WHERE new.mine = ?2 AND new.kind = old.kind AND new.other = old.other)
      ORDER BY made`,
    entry,
    written,
  );
  for (const { id, kind } of said) {
    w.event(LOGGED.linkGone, DECIDED, { link: id }, { ...note, kind, carried: true });
    forgetLink(w.db, id);
  }
}
