/** What goes with a memory or an entry that leaves the store: its smells, and its name on the rows beside the network. */

import { WRITTEN_FROM } from "../../store/links.ts";
import { attributesOf } from "../../store/rules.ts";
import { DECIDED, LOGGED, type LookWriter, listed, type Note, rows } from "../writer.ts";
import { memoriesHolding } from "./places.ts";

/** The columns beside the network that name a memory. (`embeddings` is not among them: a vector goes with its memory.
 * Nor is the log: it names what it was about, gone since or not.) */
const NAMING: readonly (readonly [table: string, column: string])[] = [
  ["smells", "memory_id"],
  ["shown", "memory_id"],
  ["shown", "region"],
  ["mentions", "region"],
  ["flags", "memory_id"],
  ["flags", "region"],
  ["gone", "now"],
];

/** Memories removed from the store. `now`: the one that stands for them, whose name the rows beside take; null: none. */
export function removeMemories(w: LookWriter, memories: readonly string[], now: string | null): void {
  for (const [table, column] of NAMING) {
    w.db.query(`UPDATE ${table} SET ${column} = ? WHERE ${column} IN ${listed(memories)}`).run(now, ...memories);
  }
  for (const memory of memories) {
    // (what brought its source is kept where another stands for it, so the source met again is kept there)
    w.db
      .query(
        "INSERT INTO gone (id, now, met_as) SELECT id, ?1, CASE WHEN ?1 IS NOT NULL THEN met_as END FROM memories WHERE id = ?2",
      )
      .run(now, memory);
  }
  w.db.query(`DELETE FROM embeddings WHERE memory_id IN ${listed(memories)}`).run(...memories);
  w.db.query(`DELETE FROM memories WHERE id IN ${listed(memories)}`).run(...memories);
}

/**
 * An entry in no memory deleted, where nothing can lead to it: no link a walk may follow, but one from an entry written
 * from it. -> whether it was.
 */
export function deleteIfUnreachable(w: LookWriter, entry: string, note: Note): boolean {
  const reached = rows(
    w.db,
    `SELECT 1 FROM links WHERE (from_id = ?1 OR to_id = ?1) AND walkable = 1 AND forgetting IS NULL
      AND kind <> '${WRITTEN_FROM}' LIMIT 1`,
    entry,
  );
  const [row] = rows<{ words: string; attributes: string }>(
    w.db,
    "SELECT words, attributes FROM entries WHERE id = ?",
    entry,
  );
  if (row === undefined || reached.length > 0 || memoriesHolding(w.db, entry).length > 0) {
    return false;
  }
  const kind = new Map(attributesOf(row.attributes)).get("kind") ?? "";
  w.event(LOGGED.entryDeleted, DECIDED, { entry }, { ...note, words: row.words, kind });
  w.db.query("UPDATE links SET forgetting = 0 WHERE (from_id = ?1 OR to_id = ?1) AND forgetting IS NULL").run(entry);
  dropSmells(w, "entry_id", entry);
  w.db.query("DELETE FROM mentions WHERE entry_id = ?").run(entry);
  w.db.query("UPDATE shown SET entry_id = NULL WHERE entry_id = ?").run(entry);
  w.db.query("UPDATE flags SET entry_id = NULL WHERE entry_id = ?").run(entry);
  w.db.query("DELETE FROM entries WHERE id = ?").run(entry);
  return true;
}

/** The smells of a memory or an entry that is going, and each sniff nothing else carries, with its readings. */
export function dropSmells(w: LookWriter, column: "memory_id" | "entry_id", id: string): void {
  // (a moment's sniff before the stretch it is within)
  const carried = rows<{ id: number }>(
    w.db,
    `SELECT DISTINCT sniffs.id FROM smells JOIN sniffs ON sniffs.id = smells.sniff_id WHERE smells.${column} = ?
      ORDER BY sniffs.within IS NULL`,
    id,
  );
  w.db.query(`DELETE FROM smells WHERE ${column} = ?`).run(id);
  for (const sniff of carried) {
    const still = rows(
      w.db,
      "SELECT 1 FROM smells WHERE sniff_id = ?1 UNION ALL SELECT 1 FROM sniffs WHERE within = ?1 LIMIT 1",
      sniff.id,
    );
    if (still.length === 0) {
      w.db.query("DELETE FROM readings WHERE sniff_id = ?").run(sniff.id);
      w.db.query("DELETE FROM sniffs WHERE id = ?").run(sniff.id);
    }
  }
}
