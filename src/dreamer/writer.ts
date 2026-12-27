/**
 * What one look of the dreamer's writes with: the store, the clock, and the log, where every change is said beside the
 * rows it changed, with why. The changes themselves are in `changes/`.
 */

import { sortedJson } from "../lib/json.ts";
import { ENTRY_REWRITTEN, ENTRY_WRITTEN, startsWaiting } from "../store/rules.ts";
import type { Store } from "../store/store.ts";

/** Who the dreamer's rows and events are by. */
export const DREAMER = "dreamer";

/** What the log calls each thing the dreamer does. A log is read by these words, so they stay the same. */
export const LOGGED = {
  memoryMade: "made",
  memoriesMerged: "memories merged",
  memoryRenamed: "memory renamed",
  memoryDeleted: "memory deleted",
  memoriesLinked: "tied",
  memoriesUnlinked: "memories unlinked",
  entryWritten: ENTRY_WRITTEN,
  entryChanged: ENTRY_REWRITTEN,
  entryDeleted: "entry deleted",
  entryPutIn: "filed",
  entryTakenOut: "taken out",
  entryForgotten: "faded",
  entriesTied: "lines tied",
  entriesTiedAgain: "tie restored",
  entriesUntied: "lines untied",
  repeatMark: "repeat marked",
  linkGone: "link snipped",
  lookedOver: "looked over",
  lookMarked: "look marked",
  followUpMarked: "follow-up marked",
} as const;

/** How much an event counts for: something added, or something taken away or decided. */
export const ADDED = 0.05;
export const DECIDED = 0.1;

export type Note = Readonly<Record<string, unknown>>;

/** Why a change is refused, where the look can be told it: the memory does not hold the entry, or nothing links the two. */
export type No = Readonly<{ is: "not in"; entry: string; memory: string }> | Readonly<{ is: "no link" }>;

/** A change the store cannot take. */
export class Refused extends Error {
  constructor(
    why: string,
    readonly no: No | null = null,
  ) {
    super(why);
  }
}

/** A delete refused because the memory holds entries the look was never shown (`added`). */
export class NotShown extends Refused {
  constructor(
    readonly memory: string,
    readonly added: readonly string[],
  ) {
    super(`the memory ${memory} holds entries added since the look was shown it: ${added.join(", ")}`);
  }
}

/** Rows of a query. */
export function rows<T>(db: Store, sql: string, ...params: (string | number | null)[]): T[] {
  return db.query(sql).all(...params) as T[]; // cast: the caller names the columns its SQL selects
}

/** `(?, ?, ...)` for a list. */
export const listed = (list: readonly unknown[]): string => `(${list.map(() => "?").join(", ")})`;

/** What changes touched, said by each as it is made. */
export class Touched {
  /** the entries, and the memories as a whole, that were acted on: no other look under way may act on them too. (Not
   * the memory an entry was changed in: two looks may each change a different entry of one memory. Counting those too would drop many calls that do not clash.) */
  readonly actedOn = new Set<string>();
  /** the memories that read otherwise now, whose summaries are to be made again */
  readonly changed = new Set<string>();

  add(more: Touched): void {
    for (const id of more.actedOn) {
      this.actedOn.add(id);
    }
    for (const id of more.changed) {
      this.changed.add(id);
    }
  }
}

export class LookWriter {
  /** the time the change being made was asked for */
  private asked: number | null = null;
  private touching = new Touched();
  /** the memories the look was given whole, in areas that landed */
  readonly lookedOver = new Set<string>();

  constructor(
    readonly db: Store,
    private readonly now: () => number,
    /** the look's id, on each of its events */
    readonly look: string,
    readonly runId = "",
    /** what each of the run's looks touched as it landed, in that order */
    readonly landed: Touched[] = [],
  ) {}

  /** The time; for a change being made, the time it was asked for. */
  clock(): number {
    return this.asked ?? this.now();
  }

  /** A change made at the time it was asked for: it is made more than once (tried, then landed) and reads the same each
   * time. -> what it found, and what it touched. */
  making<T>(at: number, change: () => T): { found: T; touched: Touched } {
    this.asked = at;
    this.touching = new Touched();
    try {
      return { found: change(), touched: this.touching };
    } finally {
      this.asked = null;
    }
  }

  /** Said by a change of what it does (`Touched`). */
  touches(actedOn: readonly string[], changed: readonly string[]): void {
    for (const id of actedOn) {
      this.touching.actedOn.add(id);
    }
    for (const id of changed) {
      this.touching.changed.add(id);
    }
  }

  /** `fn` in one transaction, or, within one already open, in a part of it undone alone where `fn` throws. */
  tx<T>(fn: () => T): T {
    const run = this.db.transaction(fn);
    return this.db.inTransaction ? run() : run.immediate();
  }

  event(
    kind: (typeof LOGGED)[keyof typeof LOGGED],
    weight: number,
    of: Readonly<{ memory?: string; entry?: string; link?: string }>,
    note: Note,
  ): void {
    this.db
      .query(
        `INSERT INTO events (at, kind, memory_id, entry_id, link_id, region, weight, confidence, actor, note)
          VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?)`,
      )
      .run(
        this.clock(),
        kind,
        of.memory ?? null,
        of.entry ?? null,
        of.link ?? null,
        weight,
        DREAMER,
        // (`sleep`: the log's word for the look)
        sortedJson({ ...note, sleep: this.look }),
      );
    if (of.link !== undefined) {
      startsWaiting(this.db, of.link);
    }
  }
}
