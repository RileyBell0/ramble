/**
 * The handles of one area: M1 a memory, E1 an entry, N1 a memory the area's own calls made. Each thing has one handle
 * wherever it is met, and a handle once given is never another thing's.
 *
 * It says what a handle names, and nothing of what the store holds: whether a call can be made is for the pending
 * changes (`pending.ts`).
 */

import type { Context, Seen } from "../shared/context/types.ts";
import type { Store } from "../store/store.ts";
import type { ChangeOf } from "./changes/changes.ts";
import { entriesHeld, memoriesHolding } from "./changes/places.ts";

export type NamedMemory = {
  readonly is: "memory";
  readonly handle: string;
  readonly id: string;
  /** a memory a call here made: what the call was answered, and what makes it where nothing has been put in it yet
   * (one never used is never made) */
  readonly made: { said: string; toMake: ChangeOf<"makeMemory"> | null } | null;
  /** merged away or deleted here */
  gone: boolean;
  /** the handle a drawing shows it by: its own, or for one made here a second, given when it is first drawn (a drawing
   * numbers every memory M) */
  drawnAs: string | null;
};

export type NamedEntry = {
  readonly is: "entry";
  readonly handle: string;
  readonly id: string;
  /** the memory it was met in */
  metIn: string;
  /** given to the look to read, or written here (one only named by a tie has not been read, and is not acted on) */
  read: boolean;
  /** split or collapsed here, and in no memory now: into which entries */
  gone: Readonly<{ by: "split" | "collapse"; into: string }> | null;
};

type Named = NamedMemory | NamedEntry;

export class Handles {
  private readonly byHandle = new Map<string, Named>();
  private readonly byId = new Map<string, Named>();
  /** what each handle has named, in order, for the look's record */
  readonly given = new Map<string, { memory: string; line?: string }[]>();
  /**
   * The entries each memory held when it was first named here, and those shown since. A delete lands only if the memory
   * holds none beyond these: learning, beside the look, can put one there that the look was never shown.
   */
  private readonly shownIn = new Map<string, readonly string[]>();
  private counts = { M: 0, E: 0 };
  /** what the look has been shown, so that a thing shown again is a pointer to it */
  readonly seen: Omit<Seen, "ids"> = { memories: new Map(), entries: new Map() };

  constructor(private readonly db: Store) {}

  // -- what a handle names ----------------------------------------------------------------------------------------------

  /** What a handle names, whatever has become of it ("M3 its name" reads as M3). */
  find(said: string): Named | null {
    return this.byHandle.get(said) ?? this.byHandle.get(/^(M\d+)\b/.exec(said)?.[1] ?? "") ?? null;
  }

  /** The memory a handle names, by the store's id (null: none, or one nothing has made yet). */
  memoryId(handle: string): string | null {
    const named = this.byHandle.get(handle);
    return named?.is !== "memory" || named.gone || (named.made?.toMake ?? null) !== null ? null : named.id;
  }

  /** A thing's handle, by the store's id. */
  handleOf(id: string): string {
    return this.byId.get(id)?.handle ?? "";
  }

  /** What every handle given so far names, by the store's id. */
  numbers(): ReadonlyMap<string, string> {
    return new Map([...this.byHandle].map(([handle, named]) => [handle, named.id]));
  }

  /** The memories made here, by the handle each was given. */
  madeHere(): NamedMemory[] {
    return [...this.byId.values()].filter((one) => one.is === "memory" && one.made !== null) as NamedMemory[]; // cast: as filtered
  }

  /** The entries of `ids` the look may act on, by handle; one it has no handle for yet is given one. */
  handlesIn(memory: string, ids: readonly string[]): NamedEntry[] {
    return ids.map((id) => {
      const entry = this.entry(id, memory);
      entry.read = true;
      return entry;
    });
  }

  /** Whether the look was shown that a memory held this entry, or has a handle for it. */
  knows(entry: string, memories: readonly string[]): boolean {
    return this.byId.has(entry) || memories.some((memory) => this.shownHeld(memory).includes(entry));
  }

  // -- giving handles ---------------------------------------------------------------------------------------------------

  private name(named: Named): void {
    this.byHandle.set(named.handle, named);
    this.byId.set(named.id, named);
    this.record(named.handle, named.is === "memory" ? { memory: named.id } : { memory: named.metIn, line: named.id });
  }

  private record(handle: string, at: { memory: string; line?: string }): void {
    this.given.set(handle, [...(this.given.get(handle) ?? []), at]);
  }

  /** A memory's handle. */
  memory(id: string): string {
    const had = this.byId.get(id);
    if (had !== undefined) {
      return had.handle;
    }
    this.counts.M += 1;
    const handle = `M${this.counts.M}`;
    this.name({ is: "memory", handle, id, made: null, gone: false, drawnAs: handle });
    this.shownIn.set(id, entriesHeld(this.db, id));
    return handle;
  }

  private entry(id: string, metIn: string): NamedEntry {
    const had = this.byId.get(id);
    if (had?.is === "entry") {
      return had;
    }
    this.counts.E += 1;
    const entry: NamedEntry = { is: "entry", handle: `E${this.counts.E}`, id, metIn, read: false, gone: null };
    this.name(entry);
    return entry;
  }

  /** The entries a memory holds given to the look to read (`only`: those of them). */
  read(memory: string, only: ReadonlySet<string> | null = null): void {
    this.memory(memory);
    this.handlesIn(
      memory,
      entriesHeld(this.db, memory).filter((id) => only === null || only.has(id)),
    );
  }

  /** Draw with these handles; anything drawn that has none is given the next. */
  draw<T>(drawn: (ids: Context["ids"]) => T): T {
    // (every number given is held, so none is given twice: a thing gone keeps its own)
    const [memories, entries] = [new Map<string, number>(), new Map<string, number>()];
    for (const named of this.byId.values()) {
      if (named.is === "entry") {
        entries.set(named.id, Number(named.handle.slice(1)));
      } else if (named.drawnAs !== null) {
        memories.set(named.id, Number(named.drawnAs.slice(1)));
      }
    }
    const had = { memories: memories.size, entries: entries.size };
    const out = drawn({ memories, entries, sources: new Set() });
    // (those it gave come after, in the order it gave them, so each is given the same number here)
    for (const id of [...memories.keys()].slice(had.memories)) {
      const made = this.byId.get(id);
      if (made?.is === "memory") {
        this.counts.M += 1;
        made.drawnAs = `M${this.counts.M}`;
        this.byHandle.set(made.drawnAs, made);
        this.record(made.drawnAs, { memory: id });
      } else {
        this.memory(id);
      }
    }
    for (const id of [...entries.keys()].slice(had.entries)) {
      this.entry(id, memoriesHolding(this.db, id)[0] ?? "");
    }
    return out;
  }

  // -- what the look was shown ------------------------------------------------------------------------------------------

  shownHeld(memory: string): readonly string[] {
    return this.shownIn.get(memory) ?? [];
  }

  /** Entries of `memory` shown after it was named. */
  shownSince(memory: string, entries: readonly string[]): void {
    this.shownIn.set(memory, [...new Set([...this.shownHeld(memory), ...entries])]);
  }

  // -- what the look's calls did to them --------------------------------------------------------------------------------

  /** The handle a memory made here gets where the call gives it none. */
  nextKey(): string {
    for (let n = 1; ; n += 1) {
      if (!this.byHandle.has(`N${n}`)) {
        return `N${n}`;
      }
    }
  }

  /** The next `count` handles for entries about to be written. */
  nextEntries(count: number): string[] {
    return Array.from({ length: count }, (_, at) => `E${this.counts.E + at + 1}`);
  }

  makes(handle: string, id: string, said: string, toMake: ChangeOf<"makeMemory"> | null): void {
    this.name({ is: "memory", handle, id, made: { said, toMake }, gone: false, drawnAs: null });
  }

  /** Entries written in `memory`, under the handles `nextEntries` gave. */
  wrote(memory: string, ids: readonly string[]): void {
    this.handlesIn(memory, ids);
  }

  /** Memories merged into one: named no more, and their entries met in the one now. */
  merged(from: readonly string[], into: string): void {
    for (const named of this.byId.values()) {
      if (named.is === "memory" && from.includes(named.id)) {
        named.gone = true;
      } else if (named.is === "entry" && from.includes(named.metIn)) {
        this.meet(named, into);
      }
    }
  }

  meet(entry: NamedEntry, memory: string): void {
    entry.metIn = memory;
    this.record(entry.handle, { memory, line: entry.id });
  }

  /** Deletes of these memories cancelled: each named again. -> their handles. */
  back(memories: readonly string[]): string[] {
    return memories.flatMap((id) => {
      const named = this.byId.get(id);
      if (named?.is !== "memory") {
        return [];
      }
      named.gone = false;
      return [named.handle];
    });
  }
}
