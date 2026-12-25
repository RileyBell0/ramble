/**
 * Where a look starts and the marks it leaves:
 * - **The start**: the regions after the newest mark's (`look marked`, the marks' key `dreamer:looks`) that have left
 *   the thinker's recent history (`settledBefore`), in the order learning wrote them.
 * - **The marks**: a look's, on the memory of the last region it started from; and the start mark of the cadence.
 * The marks are the dreamer's own record of its looks, so they are read from the log (history, not what is true now).
 * A learned region is its memory: a region's id is its memory's.
 */

import type { Store } from "../store/store.ts";
import type { Proposal } from "./follow-ups.ts";
import { ADDED, LOGGED, LookWriter, rows } from "./writer.ts";

/** The marks' own key, the `sleep` on each mark's note. */
export const LOOK_MARKS = "dreamer:looks";
/** The follow-ups' marks' key. */
const FOLLOW_UP_MARKS = "dreamer:follow-ups";

/** Where the newest mark went through: its region, and that region's number (null with the region: a start mark
 * through none); null: the store holds no mark. */
type Through = Readonly<{ through: string | null; number: number | null }>;

/** Where the newest mark went through (null: the store holds no mark): the region it sits on (a start mark through
 * none sits on the region just learned, and says so). */
function lastThrough(db: Store): Through | null {
  const row = rows<{ memory_id: string; note: string }>(
    db,
    `SELECT memory_id, note FROM events WHERE actor = 'dreamer' AND json_extract(note, '$.sleep') = ? AND kind = ?
      ORDER BY id DESC LIMIT 1`,
    LOOK_MARKS,
    LOGGED.lookMarked,
  )[0];
  if (row === undefined) {
    return null;
  }
  const note = JSON.parse(row.note) as { through?: string | null; through_number?: number | null }; // cast: our own mark's note
  // (the region by the memory the mark sits on)
  const through = note.through === null || note.through === undefined ? null : row.memory_id;
  return { through, number: note.through_number ?? null };
}

/**
 * The regions learned after a mark's (none: every region) and settled (numbered before `before`, the first of
 * the thinker's recent history), in the order of the work. A mark says how far a look went by the number of the last
 * region it started from, not by a memory's row: the dreamer may merge that region away or delete it in the very look
 * that marks it, and a region made by a merge of earlier ones is not new work.
 */
function regionsAfter(db: Store, after: Through | null, before: number): string[] {
  return regionsBetween(db, after?.number ?? -1, before);
}

/** The regions numbered after `after` and before `before`, in the order of the work. */
function regionsBetween(db: Store, after: number, before: number): string[] {
  return rows<{ id: string }>(
    db,
    "SELECT id FROM memories WHERE region_number > ? AND region_number < ? ORDER BY region_number",
    after,
    before,
  ).map((row) => row.id);
}

/**
 * Where a look starts: the region the newest finished look went through (none: the store holds no mark), and the
 * regions learned after it that have left the thinker's recent history, numbered before `settledBefore`.
 * A look over the regions the thinker is still working among would only churn what is current; those still in the recent
 * history are the first a later look starts from.
 */
export function lookStart(
  db: Store,
  settledBefore: number,
): {
  after: string | null;
  regions: string[];
  /** the last of them, where the look's mark will say it went through: read now, before the look changes anything */
  through: { id: string; number: number } | null;
} {
  const last = lastThrough(db);
  const regions = regionsAfter(db, last, settledBefore);
  return { after: last?.through ?? null, regions, through: regionRow(db, regions.at(-1) ?? null) };
}

/** A region's memory (the region's own id) and its number; null where the store holds no such region. */
function regionRow(db: Store, region: string | null): { id: string; number: number } | null {
  return region === null
    ? null
    : (rows<{ id: string; number: number }>(
        db,
        "SELECT id, region_number AS number FROM memories WHERE id = ? AND experience = 1",
        region,
      )[0] ?? null);
}

/** The newest region learning wrote; null: none. */
const lastRegion = (db: Store): string | null =>
  rows<{ id: string }>(db, "SELECT id FROM memories WHERE experience = 1 ORDER BY region_number DESC LIMIT 1")[0]?.id ??
  null;

/** The look's mark: how far it went through, as read when it started (the region's id and number). The log names
 * the region's memory, which the look itself may have merged away or deleted since. */
export function markLook(
  w: LookWriter,
  o: {
    look: string;
    through: Readonly<{ id: string; number: number }>;
    from: string | null;
    regions: number;
    /** where its area would have a follow-up look (null: nowhere) */
    proposal: Proposal | null;
  },
): void {
  w.event(
    LOGGED.lookMarked,
    ADDED,
    { memory: o.through.id },
    {
      turns: o.regions,
      by: "cadence",
      look: o.look,
      through: o.through.id,
      through_number: o.through.number,
      finished: true,
      from: o.from,
      follow_ups: { proposed: o.proposal === null ? 0 : 1, ...(o.proposal === null ? {} : { waiting: o.proposal }) },
    },
  );
}

/** A follow-up not looked at yet: the look that proposed it, when that began, and the memory its mark sits on. */
export type FollowUpWaiting = Readonly<{ look: string; at: number; memory: string; proposal: Proposal }>;

/** The oldest follow-up waiting (null: none): proposed by a look's mark, with no mark of its own. */
export function followUpWaiting(db: Store): FollowUpWaiting | null {
  const [row] = rows<{ look: string; at: number; memory: string; proposal: string }>(
    db,
    `SELECT json_extract(m.note, '$.look') AS look, m.at, m.memory_id AS memory,
        json_extract(m.note, '$.follow_ups.waiting') AS proposal
      FROM events m
      WHERE m.actor = 'dreamer' AND json_extract(m.note, '$.sleep') = ?1 AND m.kind = ?2
        AND json_extract(m.note, '$.follow_ups.waiting') IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM events f WHERE f.actor = 'dreamer' AND json_extract(f.note, '$.sleep') = ?3
          AND json_extract(f.note, '$.look') = json_extract(m.note, '$.look'))
      ORDER BY m.id LIMIT 1`,
    LOOK_MARKS,
    LOGGED.lookMarked,
    FOLLOW_UP_MARKS,
  );
  return row === undefined ? null : { ...row, proposal: JSON.parse(row.proposal) as Proposal }; // cast: our own mark's
}

/** A follow-up done with: looked at, or why it was not. */
export function markFollowUp(db: Store, { look, at, memory }: FollowUpWaiting, notLooked: string | null): void {
  const w = new LookWriter(db, () => at, FOLLOW_UP_MARKS);
  const looked = notLooked === null ? { looked: 1 } : { looked: 0, why: notLooked };
  w.event(LOGGED.followUpMarked, ADDED, { memory }, { look, ...looked });
}

/**
 * The dreamer's cadence on a store, counted off the store's marks, so that the count survives a carry-on and a new run on
 * the same store: a string of short chats would otherwise never reach a look.
 *
 * Met once a run, before it writes anything. Where the store holds a mark, the count is read off it. Where it holds
 * none, the count starts here, and once the run's first region is learned a start mark is written through the region the
 * store held last (none: every region since; the mark then sits on the region just learned), so the first look starts
 * from the regions after it and never from the whole history.
 *
 * The count is of the regions after the newest mark that have left the thinker's recent history (`settledBefore`, as
 * `lookStart` takes them). It is read afresh each time from the marks and where the recent history begins, so it moves
 * when the thinker cuts and when a look marks.
 */
export function cadenceOn(
  db: Store,
  clock: () => number,
): { since(settledBefore: number): number; after(through: number, settledBefore: number): number; learned(): void } {
  let owed: { through: string | null } | null = lastThrough(db) !== null ? null : { through: lastRegion(db) };
  return {
    // the regions settled since the newest mark (none: 0, the count starting here)
    since: (settledBefore) => {
      const last = lastThrough(db);
      return last === null ? 0 : regionsAfter(db, last, settledBefore).length;
    },
    // the regions settled after a look's `through` (the last region it starts from), the look still
    // under way and its mark not yet written: what is queued behind it
    after: (through, settledBefore) => regionsBetween(db, through, settledBefore).length,
    learned: () => {
      if (owed === null) {
        return;
      }
      const on = regionRow(db, owed.through ?? lastRegion(db));
      if (on === null) {
        throw new Error(`a look's mark sits on a region's memory, and ${owed.through ?? "no region"} has none`);
      }
      const w = new LookWriter(db, clock, LOOK_MARKS);
      const through = owed.through;
      w.event(
        LOGGED.lookMarked,
        ADDED,
        { memory: on.id },
        {
          by: "start",
          look: null,
          through,
          ...(through === null ? {} : { through_number: regionRow(db, through)?.number ?? null }),
          finished: true,
        },
      );
      owed = null;
    },
  };
}
