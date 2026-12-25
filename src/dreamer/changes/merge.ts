/**
 * Several memories made one. The one made takes every entry and every link of theirs; what two of them both had it has
 * once. They leave the store, and it stands for them wherever they are named.
 *
 * Regions among them: where all are regions, one straight after another, the one made is the
 * region for the whole stretch. Otherwise it is no region, and is joined to the regions either side of each that went.
 */

import { sortedJson } from "../../lib/json.ts";
import { CITES, forgetLink, isBothWays, LINKED_TO, setForgetting } from "../../store/links.ts";
import { FORGOTTEN } from "../../store/rules.ts";
import { ADDED, DECIDED, LOGGED, type LookWriter, listed, type Note, Refused, rows } from "../writer.ts";
import { removeMemories } from "./gone.ts";
import { joinRegions, type Making, makeMemory, readMemory } from "./memories.ts";
import { entryStands, leaves, markPlace, type Place, placesIn } from "./places.ts";

export function mergeMemories(w: LookWriter, o: Making & Readonly<{ memories: readonly string[] }>): void {
  const { id, reason } = o;
  const memories = [...new Set(o.memories)];
  if (memories.length < 2) {
    throw new Refused("a merge takes two memories or more");
  }
  const were = memories.map((memory) => readMemory(w, memory));
  const runs = runsAmong(w, memories);
  makeMemory(w, { ...o, note: { ...o.note, merged_from: memories } });

  const entries = moveEntries(w, memories, o);
  const linked = moveLinks(w, memories, o);
  removeMemories(w, memories, id);

  const [run] = runs;
  const [first, last] = [run?.[0], run?.at(-1)];
  const stretch = runs.length === 1 && run?.length === memories.length && first && last ? { first, last } : null;
  if (stretch !== null) {
    w.db
      .query(
        `UPDATE memories SET experience = 1, region_number = ?, started_at = ?, finished_at = ?, created_at = ?
          WHERE id = ?`,
      )
      .run(stretch.first.number, stretch.first.started_at, stretch.last.finished_at, stretch.last.created_at, id);
  } else {
    for (const one of runs) {
      joinAround(w, one, memories, o);
    }
  }

  // (not those merged: another area may have renamed one, and the merge names it afresh)
  w.touches([id], [id]);
  const metAs = were.flatMap((one) => one.metAs ?? []);
  w.event(
    LOGGED.memoriesMerged,
    DECIDED,
    { memory: id },
    {
      ...o.note,
      merged: memories,
      names: were.map((one) => one.name),
      kinds: were.map((one) => one.kind),
      ...(metAs.length === 0 ? {} : { met_as: metAs }),
      name: o.name,
      about: o.about,
      ...(o.kind === "" ? {} : { kind: o.kind }),
      entries: entries.held,
      shared: entries.shared,
      ties: linked,
      ...(stretch === null
        ? {}
        : { stretch: { first_region: stretch.first.number, last_region: stretch.last.number } }),
      reason,
    },
  );
}

type Region = Readonly<{
  id: string;
  number: number;
  started_at: number | null;
  finished_at: number | null;
  created_at: number;
  before: string | null;
  after: string | null;
}>;

/** The regions among the memories, in the work's order, those straight after one another together. */
function runsAmong(w: LookWriter, memories: readonly string[]): Region[][] {
  const regions = rows<Omit<Region, "before" | "after">>(
    w.db,
    `SELECT id, region_number AS number, started_at, finished_at, created_at FROM memories
      WHERE id IN ${listed(memories)} AND experience = 1 ORDER BY region_number`,
    ...memories,
  );
  const runs: Region[][] = [];
  for (const region of regions) {
    const { before, after } = readMemory(w, region.id);
    const run = runs.at(-1);
    if (run?.at(-1)?.after === region.id) {
      run.push({ ...region, before, after });
    } else {
      runs.push([{ ...region, before, after }]);
    }
  }
  return runs;
}

/** The memory made joined to the region before and the region after a run that went, and those two to each other. */
function joinAround(w: LookWriter, run: readonly Region[], memories: readonly string[], o: Making): void {
  const beside = [run[0]?.before, run.at(-1)?.after].filter(
    (one) => one != null && !memories.includes(one),
  ) as string[]; // cast: as filtered
  const note = { ...o.note, reason: o.reason, merged_into: o.id };
  for (const region of beside) {
    joinRegions(w, o.id, region, note);
  }
  const [before, after] = beside;
  if (before !== undefined && after !== undefined) {
    joinRegions(w, before, after, note);
  }
}

/**
 * Each entry's place moved to the memory made: the first it has among them, one that holds it before one it was taken
 * out of. It is forgotten there only if it was in all that held it. -> how many are held, and how many by several.
 */
function moveEntries(w: LookWriter, memories: readonly string[], o: Making): { held: number; shared: number } {
  const count = { held: 0, shared: 0 };
  const places = memories.flatMap((memory) => placesIn(w.db, memory));
  const byEntry = new Map<string, Place[]>();
  for (const place of [...places.filter((one) => one.held), ...places.filter((one) => !one.held)]) {
    byEntry.set(place.entry, [...(byEntry.get(place.entry) ?? []), place]);
  }
  for (const [entry, [kept, ...others]] of byEntry) {
    if (kept === undefined) {
      continue;
    }
    // (a place outlives an entry deleted from the store, which nobody can act on)
    w.touches(entryStands(w.db, entry) ? [entry] : [], [o.id]);
    w.db.query("UPDATE links SET from_id = ? WHERE id = ?").run(o.id, kept.id);
    const note: Note = { ...o.note, memory: o.id, line: entry, reason: o.reason, merged_from: kept.memory };
    w.event(LOGGED.entryPutIn, ADDED, { link: kept.id }, kept.held ? note : { ...note, set_out_before: true });
    if (!kept.held) {
      continue;
    }
    const held = others.filter((one) => one.held);
    for (const place of held) {
      leaves(w, place, o.reason, { ...o.note, merged_into: o.id });
    }
    count.held += 1;
    count.shared += held.length > 0 ? 1 : 0;
    if (kept.forgotten && held.every((one) => one.forgotten)) {
      markPlace(w, { ...kept, memory: o.id }, FORGOTTEN, o.reason, { ...o.note, carried: true, merged_from: memories });
    } else if (kept.forgotten) {
      setForgetting(w.db, kept.id, null);
    }
  }
  return count;
}

type Link = Readonly<{
  id: string;
  from: string;
  to: string;
  kind: string;
  forgetting: number | null;
  attributes: string;
}>;

/**
 * Every other link of theirs moved to the memory made. One between two of them goes; so does one the memory made has
 * already, and a citation's quotes are kept on the one that stays. -> how many links to other memories were moved.
 */
function moveLinks(w: LookWriter, memories: readonly string[], o: Making): number {
  let linked = 0;
  const moved = (end: string): string => (memories.includes(end) ? o.id : end);
  const columns = 'id, from_id AS "from", to_id AS "to", kind, forgetting, attributes';
  const goes = (link: Link, note: Note = {}): void => {
    if (link.forgetting === null) {
      w.event(
        LOGGED.linkGone,
        DECIDED,
        { link: link.id },
        { ...o.note, kind: link.kind, reason: o.reason, merged_into: o.id, ...note },
      );
      forgetLink(w.db, link.id);
    }
  };
  for (const link of rows<Link>(
    w.db,
    `SELECT ${columns} FROM links
      WHERE residence = 0 AND (from_id IN ${listed(memories)} OR to_id IN ${listed(memories)}) ORDER BY rowid`,
    ...memories,
    ...memories,
  )) {
    const [from, to] = [moved(link.from), moved(link.to)];
    if (from === to) {
      goes(link);
      continue;
    }
    const [same] = rows<Link>(
      w.db,
      `SELECT ${columns} FROM links WHERE kind = ?1 AND id <> ?2 AND residence = 0
        AND ((from_id = ?3 AND to_id = ?4) OR (?5 AND from_id = ?4 AND to_id = ?3)) ORDER BY rowid LIMIT 1`,
      link.kind,
      link.id,
      from,
      to,
      isBothWays(link.kind) ? 1 : 0,
    );
    if (same !== undefined && (same.forgetting === null || link.forgetting !== null)) {
      if (link.kind === CITES && link.forgetting === null) {
        keepQuotes(w, same, link);
      }
      goes(link, { kept: same.id });
      continue;
    }
    w.db.query("UPDATE links SET from_id = ?, to_id = ? WHERE id = ?").run(from, to, link.id);
    if (link.kind === LINKED_TO && link.forgetting === null) {
      w.event(
        LOGGED.memoriesLinked,
        ADDED,
        { link: link.id },
        { kind: link.kind, reason: o.reason, merged_into: o.id },
      );
      linked += 1;
    }
  }
  return linked;
}

/** What a citation quotes added to what another of the same thing does, each quote once. */
function keepQuotes(w: LookWriter, on: Link, going: Link): void {
  const quotes = [on, going].flatMap(({ attributes }) => (JSON.parse(attributes) as { rows?: unknown[] }).rows ?? []); // cast: a citation's attributes
  const each = new Map(quotes.map((quote) => [sortedJson(quote), quote]));
  w.db
    .query("UPDATE links SET attributes = json_set(attributes, '$.rows', json(?)) WHERE id = ?")
    .run(JSON.stringify([...each.values()]), on.id);
}
