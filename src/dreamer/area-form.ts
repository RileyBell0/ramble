/**
 * An area of the store as the dreamer's look is shown it: memories read and drawn as every reader's are
 * (`shared/context`), each with a handle of the look's own (M1 ...; an entry E1 ..., one handle wherever it is met).
 * What the dreamer alone is given (the entries forgotten in a memory, how often one was met again, the ties the
 * thinker is not shown) is the store reader's to add (`read-memory.ts`). `explore` gives a memory whole and
 * what the curator's walk reaches one step out from it, by summary. What the look was shown before is a pointer. Reads
 * only.
 */

import { areaChunks, aroundMemory } from "../curator/area.ts";
import { reading, type Shown, THE_DREAMER } from "../curator/view.ts";
import { countTokens } from "../lib/tokens.ts";
import { type XmlNode, xmlEl, xmlOf } from "../lib/xml.ts";
import { prepareMemories } from "../shared/context/prepare.ts";
import { prepareMemory } from "../shared/context/prepare-memory.ts";
import { renderMemories, renderMemory } from "../shared/context/render.ts";
import type { Entry as DrawnEntry, Memory } from "../shared/context/types.ts";
import type { Store } from "../store/store.ts";
import type { Handles } from "./handles.ts";

/** How memories are drawn for the dreamer. */
const DRAWN_AS = THE_DREAMER.drawnAs;

/** The room `explore` has for what lies around a memory, in tokens. The memory itself is given whole whatever its
 * size. */
const AROUND_ROOM = 3_000;

// -- drawing -----------------------------------------------------------------------------------------------------------

/** For a drawing that sizes nothing. */
const UNCOUNTED = (): number => 0;

/** Memories drawn with the look's handles: every one a handle first, then every entry shown, then what they name. */
function drawnFor(db: Store, handles: Handles, members: readonly Shown[]): XmlNode[] {
  for (const one of members) {
    handles.memory(one.id);
  }
  for (const one of members) {
    if (one.level === "whole") {
      handles.read(one.id);
    }
  }
  const chunks = areaChunks(db, reading(db, UNCOUNTED, THE_DREAMER), members);
  return handles.draw((ids) => renderMemories(prepareMemories(chunks, { ...handles.seen, ids }), DRAWN_AS));
}

const asArea = (nodes: XmlNode[]): string => xmlOf(xmlEl("area", [], "", nodes));

/** An area as the look is sent it. */
export const areaXml = (db: Store, handles: Handles, members: readonly Shown[]): string =>
  asArea(drawnFor(db, handles, members));

/**
 * Memories as the look is sent them again, where a delete of its did not land: each with only the entries
 * given (those added since): a pointer to the memory, which it was shown above, with what it has gained, as any reader
 * is shown a memory again. The new entries are given their handles, as `explore` gives them.
 */
export function addedXml(
  db: Store,
  handles: Handles,
  memories: readonly Readonly<{ memory: string; added: readonly string[] }>[],
): string {
  const store = reading(db, UNCOUNTED, THE_DREAMER);
  const nodes = memories.map(({ memory, added }) => {
    handles.shownSince(memory, added);
    handles.read(memory, new Set(added));
    const now = store.at(memory, "whole");
    const before = without(now, new Set(added));
    return handles.draw((ids) => {
      const seen = { memories: new Map(), entries: new Map(), ids };
      prepareMemory(before, seen);
      return renderMemory(prepareMemory(now, seen), DRAWN_AS);
    });
  });
  return asArea(nodes);
}

/** A memory as it was before these entries came to it. */
function without(memory: Memory, added: ReadonlySet<string>): Memory {
  const had = (entries: DrawnEntry[]): DrawnEntry[] => entries.filter((one) => !added.has(one.databaseId));
  return {
    ...memory,
    firstLook: memory.firstLook && { ...memory.firstLook, entries: had(memory.firstLook.entries) },
    entries: had(memory.entries),
    addedLater: had(memory.addedLater),
  };
}

/** `explore`'s reply: the memory whole, and what lies around it by its summary. */
export const exploreXml = (db: Store, handles: Handles, memory: string): string =>
  xmlOf(
    drawnFor(db, handles, [
      { id: memory, level: "whole" },
      ...aroundMemory(db, memory, handles.seen.memories, AROUND_ROOM, countTokens).map(
        (id): Shown => ({ id, level: "summary" }),
      ),
    ]),
  );
