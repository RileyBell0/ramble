/**
 * What mattered in a region: each thing its work kept, linked, learned, filed into or made is given the smell of the
 * region's stretch of thinking (its sniff), so a later look in a like state finds it. The readings that sniff holds are
 * `readings.ts`'s.
 */

import { HOLDS } from "../store/links.ts";
import type { Store } from "../store/store.ts";
import type { End, Plan } from "./plan.ts";

/** The ways a thing can come to have mattered, in the order a smell names them. `made`: a memory made here, or a source
 * met here, that no region's smell is on yet. */
const HOWS = ["kept", "linked", "learned", "filed", "made"] as const;
type How = (typeof HOWS)[number];

/** The plan's rows are in the store already. -> the sniff of the region's stretch, and how many things mattered. */
export function writeSmells(db: Store, plan: Plan, now: number): { sniff: number; things: number } {
  const { region, learned, kept, linked, met } = plan.smells;
  const mattered = new Map<string, { end: End; hows: Set<How> }>();
  const add = (end: End, how: How): void => {
    if ("memory" in end && end.memory === region) {
      return;
    }
    const key = JSON.stringify(end);
    const one = mattered.get(key) ?? { end, hows: new Set<How>() };
    one.hows.add(how);
    mattered.set(key, one);
  };

  for (const end of kept) {
    add(end, "kept");
  }
  for (const end of linked) {
    add(end, "linked");
  }
  for (const { entry } of learned) {
    add({ entry }, "learned");
  }
  const holding = db.query<{ id: string }, [string, string]>(
    "SELECT from_id AS id FROM links WHERE kind = ? AND to_id = ?",
  );
  for (const { id } of learned.flatMap((one) => holding.all(HOLDS, one.entry))) {
    add({ memory: id }, "filed");
  }
  const smelled = db.query("SELECT 1 FROM smells WHERE memory_id = ? LIMIT 1");
  for (const memory of [...plan.memories.map((one) => one.id), ...met]) {
    if (smelled.get(memory) === null) {
      add({ memory }, "made");
    }
  }

  const sniff = newSniff(db, null, now);
  addSmell(db, sniff, { memory: region }, "own", now);
  for (const { end, hows } of mattered.values()) {
    addSmell(db, sniff, end, HOWS.filter((how) => hows.has(how)).join(" "), now);
  }
  return { sniff, things: mattered.size };
}

/** A sniff, of a stretch of the thinking (`within` null), or of a moment within a stretch. */
export function newSniff(db: Store, within: number | null, now: number): number {
  return Number(db.query("INSERT INTO sniffs (within, created_at) VALUES (?, ?)").run(within, now).lastInsertRowid);
}

/** A thing given a sniff to carry; `how`: what put it there. */
export function addSmell(db: Store, sniff: number, end: End, how: string, now: number): void {
  db.query("INSERT INTO smells (sniff_id, memory_id, entry_id, how, created_at) VALUES (?, ?, ?, ?, ?)").run(
    sniff,
    "memory" in end ? end.memory : null,
    "entry" in end ? end.entry : null,
    how,
    now,
  );
}
