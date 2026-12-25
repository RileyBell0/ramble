import type { Entry, StoredMemory, TieEnd } from "../shared/context/types.ts";
import { sortedEnds } from "../shared/context/util.ts";
import { CITES } from "./links.ts";
import { MemorySchema, ResidingSchema, SAID, SAID_BACK, TiedSchema } from "./read-memory-rows.ts";
import { FORGOTTEN } from "./rules.ts";
import type { Store } from "./store.ts";

// A memory as the store holds it now, all of it: its attributes, its summaries, its ties as a whole, and its entries
// with theirs. How much of it a place shows (its level) is that place's to say, not the store's. `forDreamer`: with
// what only the dreamer is given (the entries forgotten in it and still counting down, each marked; how often each was
// met again; the ties that are not drawn, and the words it gave a tie). With it, when the region it is a memory of
// began and ended (null: it is not an experience's). Null: no such memory.
//
// Three queries: the memory's row, its entries (`v_entries_in_memories`), and the links of each. Each row is read by
// a schema (`read-memory-rows.ts`)
export function readMemory(
  db: Store,
  databaseId: string,
  forDreamer = false,
): { memory: StoredMemory; region: { started: Temporal.Instant; ended: Temporal.Instant } | null } | null {
  const row = MemorySchema.nullable().parse(
    db
      .query(
        `SELECT
           id,
           experience,
           attributes,
           summary_holds,
           summary_gist,
           summary_line,
           started_at,
           finished_at
         FROM memories
         WHERE id = ?`,
      )
      .get(databaseId),
  );
  if (row === null) {
    return null;
  }

  const { firstLook, entries, addedLater } = entriesIn(db, databaseId, row.experience, forDreamer);
  const [first] = firstLook;
  const memory: StoredMemory = {
    ...row.memory,
    ties: linksOf(db, databaseId, forDreamer).ties,
    // (its entries come in the order learned, so the look was read when its first was)
    firstLook: first === undefined ? null : { read: first.learnedAt, entries: firstLook },
    entries,
    addedLater,
  };
  return { memory, region: row.region };
}

// the entries in a memory, in the order they are drawn, in the three lists a memory holds them in: its first look (a
// source's originals), its entries, and those added later (what came to an experience's after it was learned). One
// forgotten there is the dreamer's alone to see, until its countdown ends
function entriesIn(
  db: Store,
  memoryId: string,
  ofExperience: boolean,
  forDreamer: boolean,
): { firstLook: Entry[]; entries: Entry[]; addedLater: Entry[] } {
  const rows = ResidingSchema.array().parse(
    db
      .query(
        `SELECT
           id,
           words,
           attributes,
           learned_at,
           original,
           forgetting
         FROM v_entries_in_memories
         WHERE memory_id = ?
           AND (forgetting IS NULL${forDreamer ? " OR forgetting > 0" : ""})
         ORDER BY learned_at, written, joined`,
      )
      .all(memoryId),
  );

  const all = rows.map(({ entry, original, repeated, forgotten }) => {
    const { ties, cites, how } = linksOf(db, entry.databaseId, forDreamer);
    const attrs = { ...entry.attrs };
    if (forDreamer && repeated > 0) {
      attrs["repeated"] = String(repeated);
    }
    if (forDreamer && how.length > 0) {
      attrs["how"] = how.join("; ");
    }
    if (forgotten) {
      attrs["fading"] = FORGOTTEN;
    }
    return { original, entry: { ...entry, attrs, from: cites, ties } satisfies Entry };
  });
  const originals = all.filter((one) => one.original).map((one) => one.entry);
  const rest = all.filter((one) => !one.original).map((one) => one.entry);
  // (a source's memory draws its originals apart, as its first look; an experience's, what came to it later)
  return ofExperience
    ? { firstLook: [], entries: originals, addedLater: rest }
    : { firstLook: originals, entries: rest, addedLater: [] };
}

// what an entry or a memory is tied to, by the name each tie is said by at its end, what it cites, and the words any
// of its ties was given: the links from it, and with them the few links to it that are said from both ends. One not
// `drawn` is the dreamer's alone
function linksOf(
  db: Store,
  databaseId: string,
  forDreamer: boolean,
): { ties: StoredMemory["ties"]; cites: TieEnd[]; how: string[] } {
  const shown = `AND forgetting IS NULL ${forDreamer ? "" : "AND drawn = 1"}`;
  const rows = TiedSchema.array().parse(
    db
      .query(
        `SELECT
           kind,
           0 AS back,
           to_is AS "is",
           to_id AS id,
           json_extract(attributes, '$.how') AS how,
           rowid AS made
         FROM links
         WHERE from_id = ?
           AND kind IN (${quoted([...SAID, CITES])})
           ${shown}
         UNION ALL
         SELECT
           kind,
           1 AS back,
           from_is AS "is",
           from_id AS id,
           json_extract(attributes, '$.how') AS how,
           rowid AS made
         FROM links
         WHERE to_id = ?
           AND kind IN (${quoted(Object.keys(SAID_BACK))})
           ${shown}
         ORDER BY made`,
      )
      .all(databaseId, databaseId),
  );

  const { [CITES]: cites = [], ...ties } = Object.groupBy(rows, (row) => row.name);
  return {
    ties: Object.fromEntries(
      Object.entries(ties).map(([name, tied]) => [name, sortedEnds((tied ?? []).map((one) => one.end))]),
    ),
    cites: cites.map((one) => one.end),
    how: rows.flatMap((row) => row.how ?? []),
  };
}

const quoted = (words: readonly string[]): string => words.map((word) => `'${word}'`).join(", ");
