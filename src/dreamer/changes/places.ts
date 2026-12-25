/** An entry's place in a memory: put there, taken out, or forgotten there. */

import { FORGET_LOOKS, forgetLink, HOLDS, setForgetting, writeLink } from "../../store/links.ts";
import { isOriginal } from "../../store/residence.ts";
import { FADE_DEGREES, FORGOTTEN, inMemorySql, memoryLinesOrderSql } from "../../store/rules.ts";
import type { Store } from "../../store/store.ts";
import { ADDED, DECIDED, DREAMER, LOGGED, type LookWriter, type Note, Refused, rows } from "../writer.ts";

/** An entry's place in a memory. `held`: it is there, forgotten or not; else it was taken out. */
export type Place = Readonly<{ id: string; memory: string; entry: string; held: boolean; forgotten: boolean }>;

/** Said by a change that finds the store as it would have made it. */
export type Already = Readonly<{ already: true }>;
export const ALREADY: Already = { already: true };

/** The places of a memory's entries, or of one entry in it, in the order they were made. */
export function placesIn(db: Store, memory: string, entry: string | null = null): Place[] {
  return rows<{ id: string; memory: string; entry: string; forgetting: number | null }>(
    db,
    `SELECT id, from_id AS memory, to_id AS entry, forgetting FROM links
      WHERE from_id = ? AND residence = 1 ${entry === null ? "" : "AND to_id = ?"} ORDER BY rowid`,
    ...(entry === null ? [memory] : [memory, entry]),
  ).map(({ forgetting, ...place }) => ({
    ...place,
    held: forgetting === null || forgetting > 0,
    forgotten: forgetting !== null && forgetting > 0,
  }));
}

/** An entry's place in a memory that holds it, or the refusal that it does not. */
export function placeHeld(db: Store, memory: string, entry: string): Place {
  const place = placesIn(db, memory, entry)[0];
  if (place === undefined || !place.held) {
    throw new Refused(`the memory ${memory} does not hold the entry ${entry}`, { is: "not in", entry, memory });
  }
  return place;
}

/** The entries a memory holds, forgotten there or not, in the order they were learned. */
export function entriesHeld(db: Store, memory: string): string[] {
  return rows<{ id: string }>(
    db,
    `SELECT place.to_id AS id FROM links place
      WHERE place.from_id = ? AND place.residence = 1 AND ${inMemorySql("place")}
      ORDER BY ${memoryLinesOrderSql("place")}`,
    memory,
  ).map((row) => row.id);
}

/** The memories that hold an entry, forgotten there or not, in the order it was put in them (a grouping is none). */
export function memoriesHolding(db: Store, entry: string): string[] {
  return rows<{ id: string }>(
    db,
    `SELECT m.id FROM links place JOIN memories m ON m.id = place.from_id AND m.visible = 1
      WHERE place.to_id = ? AND place.residence = 1 AND ${inMemorySql("place")} ORDER BY place.rowid`,
    entry,
  ).map((row) => row.id);
}

export const memoryStands = (db: Store, id: string): boolean =>
  rows(db, "SELECT 1 FROM memories WHERE id = ?", id).length > 0;
export const entryStands = (db: Store, id: string): boolean =>
  rows(db, "SELECT 1 FROM entries WHERE id = ?", id).length > 0;

type OnEntry = Readonly<{ entry: string; memory: string; reason: string; note: Note }>;

/** An entry put in a memory: a new place there, or the one it had before it was taken out. */
export function putIn(w: LookWriter, { entry, memory, reason, note }: OnEntry): Already | undefined {
  if (!memoryStands(w.db, memory)) {
    throw new Refused(`the store holds no memory ${memory}`);
  }
  if (!entryStands(w.db, entry)) {
    throw new Refused(`the store holds no entry ${entry}`);
  }
  const had = placesIn(w.db, memory, entry)[0];
  if (had?.held === true) {
    return ALREADY;
  }
  if (had !== undefined) {
    setForgetting(w.db, had.id, null);
  }
  w.touches([entry], [memory]);
  const link =
    had?.id ??
    writeLink(w.db, {
      id: crypto.randomUUID(),
      kind: HOLDS,
      from: ["memory", memory],
      to: ["entry", entry],
      created_at: w.clock(),
      created_by: DREAMER,
      original: isOriginal(w.db, memory, entry, false),
    });
  w.event(
    LOGGED.entryPutIn,
    ADDED,
    { link },
    { ...note, memory, line: entry, reason, ...(had === undefined ? {} : { revived: true }) },
  );
  return undefined;
}

/** An entry taken out of a memory. The event says which others still hold it. */
export function takeOut(w: LookWriter, { entry, memory, reason, note }: OnEntry): void {
  const place = placeHeld(w.db, memory, entry);
  const elsewhere = memoriesHolding(w.db, entry).filter((one) => one !== memory);
  leaves(w, place, reason, { ...note, also_in: elsewhere, dropped_from_view: elsewhere.length === 0 });
}

/** A place ended, and said. */
export function leaves(w: LookWriter, place: Place, reason: string, note: Note): void {
  w.touches([place.entry], [place.memory]);
  w.event(
    LOGGED.entryTakenOut,
    DECIDED,
    { link: place.id },
    { ...note, memory: place.memory, line: place.entry, reason },
  );
  forgetLink(w.db, place.id);
}

/** An entry forgotten in a memory, or the forgetting taken back: `degree` is the word the look gave. */
export function forgetIn(w: LookWriter, { degree, ...o }: OnEntry & Readonly<{ degree: string }>): void {
  if (!FADE_DEGREES.includes(degree)) {
    throw new Refused(`an entry is marked ${FADE_DEGREES.join(" or ")}, not "${degree}"`);
  }
  markPlace(w, placeHeld(w.db, o.memory, o.entry), degree, o.reason, o.note);
}

/** A place marked forgotten, or not, and said. */
export function markPlace(w: LookWriter, place: Place, degree: string, reason: string, note: Note): void {
  w.touches([place.entry], [place.memory]);
  w.event(
    LOGGED.entryForgotten,
    DECIDED,
    { link: place.id },
    { ...note, memory: place.memory, line: place.entry, degree, reason },
  );
  setForgetting(w.db, place.id, degree === FORGOTTEN ? FORGET_LOOKS : null);
}
