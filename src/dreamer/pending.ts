/**
 * An area's pending changes: every call the look has made, held here, and nowhere else, until the area lands. Nothing
 * is written before then.
 *
 *   propose  a call's changes tried on the store with every earlier one made first, all in a transaction that is
 *            rolled back: yes, and the call is held; no, and why, and it is not
 *   land     every call made again in one transaction, and a summary owed for each memory they changed
 *
 * The store itself is the judge both times, so nothing else keeps a copy of what it would be. Learning runs beside the
 * look, and so may another look (a follow-up beside the next look), so a call that could be made when it was proposed may not be when it lands:
 * it is then dropped, and said (`notLanded`). A call's changes are made together or not at all.
 *
 * Two that need more than a no:
 * - a delete of a memory that has gained an entry the look was never shown (`NotShown`) is held as any other, and as the
 *   area lands nothing is written and the delete is let go, for the look to show the entry and ask again;
 * - a call on what another look has changed since this one's area was drawn (`since`) is refused: the look that lands
 *   first has it.
 */

import { machineNow } from "../lib/dates.ts";
import { logFor } from "../log/log.ts";
import { SUMMARY_OWED } from "../store/rules.ts";
import { beginStep } from "../store/steps.ts";
import { rolledBack, transaction } from "../store/store.ts";
import { type Change, type Found, make } from "./changes/changes.ts";
import { entriesHeld } from "./changes/places.ts";
import { type LookWriter, listed, NotShown, Refused, Touched } from "./writer.ts";

const log = logFor("dreamer");

/** One call: as the record names it, what it changes, and when it was made. */
type Call = Readonly<{ said: string; changes: readonly Change[]; at: number }>;

/** The answer to a call proposed. `already`: the store reads so already, so there is nothing to hold. */
export type Answer<T> =
  | Readonly<{ yes: true; already: boolean; found: readonly Found[]; read: T }>
  | Readonly<{ yes: false; error: Refused }>;

/** A delete noted that cannot land now: its call, the memory, the entries added since the area named it. */
type Cancelled = Readonly<{ call: Call; memory: string; added: readonly string[] }>;

/** Thrown inside a landing to roll it back: a delete cannot land now. */
class Again extends Error {}

export class Pending {
  /** the area's calls, each with its changes, in the order made */
  readonly calls: Call[] = [];
  /** the calls that could not land, each with why */
  readonly notLanded: string[] = [];

  /** how many looks had landed when this area was drawn */
  private readonly since: number;

  constructor(private readonly w: LookWriter) {
    this.since = w.landed.length;
  }

  /** A call's changes tried (`propose`, above); `then`: what to read with them made. */
  propose<T>(said: string, changes: readonly Change[], then: () => T): Answer<T> {
    const call: Call = { said, changes, at: this.w.clock() };
    this.calls.push(call);
    const answer = rolledBack(this.w.db, (): Answer<T> => {
      const { refused, found } = this.made();
      const no = refused.find((one) => one.call === call)?.error;
      return no !== undefined && !(no instanceof NotShown)
        ? { yes: false, error: no }
        : { yes: true, already: found.length > 0 && !found.includes(null), found, read: then() };
    });
    if (!answer.yes || answer.already) {
      this.drop([call]);
    }
    return answer;
  }

  /** The memories in the store that a memory here stands for: itself, those a merge here made it of, or none where a
   * call here made it. */
  storeMemories(memory: string): string[] {
    for (const change of this.calls.flatMap((call) => call.changes)) {
      if (change.name === "mergeMemories" && change.o.id === memory) {
        return change.o.memories.flatMap((one) => this.storeMemories(one));
      }
      if (change.name === "makeMemory" && change.o.id === memory) {
        return [];
      }
    }
    return [memory];
  }

  drop(calls: readonly Call[]): void {
    for (const call of calls) {
      this.calls.splice(this.calls.indexOf(call), 1);
    }
  }

  /** Every call's changes made, in order, a call's all or none. -> the calls refused, with why; what the last call
   * found; and what those made touched. */
  private made(): { refused: { call: Call; error: Refused }[]; found: Found[]; touched: Touched } {
    let found: Found[] = [];
    const touched = new Touched();
    const refused: { call: Call; error: Refused }[] = [];
    // what the memories to be deleted held before any of the area's own changes
    const held = new Map(
      this.calls.flatMap(({ changes }) =>
        changes.flatMap((one) =>
          one.name === "deleteMemory"
            ? [[one, this.storeMemories(one.o.memory).flatMap((memory) => entriesHeld(this.w.db, memory))] as const]
            : [],
        ),
      ),
    );
    const others = this.w.landed.slice(this.since);
    for (const call of this.calls) {
      try {
        this.w.tx(() => {
          const each = call.changes.map((one) =>
            make(
              this.w,
              one.name === "deleteMemory" ? { ...one, o: { ...one.o, before: held.get(one) ?? [] } } : one,
              call.at,
            ),
          );
          const its = new Touched();
          for (const one of each) {
            its.add(one.touched);
          }
          const shared = [...its.actedOn].filter((id) => others.some((other) => other.actedOn.has(id)));
          if (shared.length > 0) {
            throw new Refused(`another look changed what it touches after this area was drawn: ${shared.join(", ")}`);
          }
          found = each.map((one) => one.found);
          touched.add(its);
        });
      } catch (error) {
        if (!(error instanceof Refused)) {
          throw error;
        }
        refused.push({ call, error });
      }
    }
    return { refused, found, touched };
  }

  /** `fn` over the store with the area's calls made, in a write rolled back. */
  read<T>(fn: () => T): T {
    return rolledBack(this.w.db, () => {
      this.made();
      return fn();
    });
  }

  /**
   * The calls made for good, in one transaction (a step of the store's history of its own), and in it `then` (the
   * look's record of the area). A call refused is dropped and said. -> the deletes that cannot land now, let go with
   * nothing written; none: landed.
   */
  land(then: () => void): readonly Cancelled[] {
    let cancelled: Cancelled[] = [];
    try {
      const landed = transaction(this.w.db, () => {
        // (its own step first, so what it changes is filed under it in the store's history; at the time it lands, not
        // the look's clock, which stands at the look's start)
        beginStep(this.w.db, {
          kind: "dreamer",
          who: this.w.look,
          region: null,
          runId: this.w.runId,
          at: machineNow(),
        });
        const { refused, touched } = this.made();
        cancelled = refused.flatMap(({ call, error }) =>
          error instanceof NotShown ? [{ call, memory: error.memory, added: error.added }] : [],
        );
        if (cancelled.length > 0) {
          throw new Again();
        }
        this.w.db
          .query(`UPDATE memories SET summary_from = ? WHERE id IN ${listed([...touched.changed])}`)
          .run(SUMMARY_OWED, ...touched.changed);
        for (const { call, error } of refused) {
          this.notLanded.push(`${call.said}: ${error.message}`);
        }
        then();
        return touched;
      });
      this.w.landed.push(landed);
    } catch (error) {
      if (!(error instanceof Again)) {
        throw error;
      }
      this.drop(cancelled.map((one) => one.call));
      return cancelled;
    }
    log.happened("what it did landed", { calls: this.calls.map((call) => call.said), notLanded: this.notLanded });
    this.calls.length = 0;
    return [];
  }
}
