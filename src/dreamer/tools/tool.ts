/**
 * What the dreamer's tools share. A tool reads a call: which things its handles name, and whether what it needs is
 * there. It then proposes the change (`propose`), and the pending changes say yes or no (`pending.ts`). It keeps
 * nothing itself, and works out nothing about the store.
 */

import { join } from "node:path";
import { wording } from "../../lib/wording.ts";
import type { Store } from "../../store/store.ts";
import type { Change } from "../changes/changes.ts";
import type { Handles, NamedEntry, NamedMemory } from "../handles.ts";
import type { Answer, Pending } from "../pending.ts";
import type { Refused } from "../writer.ts";

/** The look's name, on its events' notes and its files. */
export const KEEPING_AREA = "keeping-area";

/** A text of the look's (`prompts/keeping-area-<name>.md`). */
export const saidAs = (name: string, fields: Readonly<Record<string, string>> = {}): string =>
  wording(join(import.meta.dir, "..", "prompts"), `${KEEPING_AREA}-${name}`, fields);

/** A call's answer. `refused`: why nothing came of it, for the look's record (null: it was not refused). */
export type Reply = Readonly<{ said: string; refused: string | null }>;

/** What a tool works with: the handles, the store as it stands, and the one place its change goes. */
export type Working = Readonly<{
  db: Store;
  handles: Handles;
  pending: Pick<Pending, "storeMemories" | "read">;
  /** a change tried; `uses`: memories it needs, made first where nothing has made them yet; `then`: what to read with
   * it made */
  propose: <T = undefined>(changes: readonly Change[], uses?: readonly NamedMemory[], then?: () => T) => Answer<T>;
}>;

export type Args = Readonly<Record<string, unknown>>;
export type Tool = (args: Args, area: Working) => Reply;

// -- answering ----------------------------------------------------------------------------------------------------------

export const yes = (name: string, fields: Readonly<Record<string, string>> = {}): Reply => ({
  said: saidAs(name, fields),
  refused: null,
});

export const no = (name: string, fields: Readonly<Record<string, string>> = {}, why = name): Reply => ({
  said: saidAs(name, fields),
  refused: why,
});

/** The pending changes said no: in the words for why, where the look has any. `memory`, `unlinked`: as the call named
 * them. */
export function saidNo(
  error: Refused,
  area: Working,
  named: Readonly<{ memory?: string; unlinked?: Readonly<{ entry: string; from: string }> }> = {},
): Reply {
  if (error.no?.is === "not in" && named.memory !== undefined) {
    return no("not-in", { entry: area.handles.handleOf(error.no.entry), memory: named.memory }, error.message);
  }
  return error.no?.is === "no link" && named.unlinked !== undefined
    ? no("no-link", named.unlinked, error.message)
    : no("not-written", {}, error.message);
}

export const isReply = (one: object): one is Reply => "said" in one;

// -- reading a call -------------------------------------------------------------------------------------------------------

export const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** The handles a call lists, each once. */
export const listOf = (value: unknown): string[] => [
  ...new Set((Array.isArray(value) ? value : []).map(textOf).filter((one) => one !== "")),
];

/** The memory a handle names, or the answer that it names none. */
export function memoryNamed(said: string, { handles }: Working): NamedMemory | Reply {
  const named = handles.find(said);
  if (named?.is === "memory" && !named.gone) {
    return named;
  }
  if (/^E\d+$/.test(said)) {
    return no("not-an-entry", { handle: said });
  }
  return named !== null || /^M\d+\b/.test(said)
    ? no("no-memory", { memory: said })
    : no("not-created", { memory: said || "(none named)" });
}

/** The entry a handle names, or the answer that it names none the look can act on. */
export function entryNamed(said: string, { handles }: Working): NamedEntry | Reply {
  const named = handles.find(said);
  if (named?.is !== "entry" || !named.read) {
    return no("not-an-entry", { handle: said || "(none named)" });
  }
  if (named.gone !== null) {
    const { by, into } = named.gone;
    return by === "split"
      ? no("split-earlier", { entry: said, parts: into })
      : no("collapsed-earlier", { entry: said, new: into });
  }
  return named;
}

/** The entries several handles name, each once, or the answer for the first that names none. */
export function entriesNamed(said: readonly string[], area: Working): NamedEntry[] | Reply {
  const found = new Set<NamedEntry>();
  for (const one of said) {
    const named = entryNamed(one, area);
    if (isReply(named)) {
      return named;
    }
    found.add(named);
  }
  return [...found];
}

/** The two things a call joins or parts, or the answer for the one that names none. */
export function endsNamed(
  from: string,
  to: string,
  area: Working,
): readonly [NamedMemory | NamedEntry, NamedMemory | NamedEntry] | Reply {
  const either = (said: string): NamedMemory | NamedEntry | Reply =>
    /^E\d+$/.test(said) ? entryNamed(said, area) : memoryNamed(said, area);
  const [a, b] = [either(from), either(to)];
  return isReply(a) ? a : isReply(b) ? b : [a, b];
}

// -- entries written in place of others -----------------------------------------------------------------------------------

/** The kind a call gives a memory, on one line. */
export const kindOf = (value: unknown): string => textOf(value).replace(/\s+/g, " ");

/** The kind a call gives an entry (null: it keeps the one it stands in place of). */
export const kindGiven = (value: unknown): string | null => textOf(value) || null;
