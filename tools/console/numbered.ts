/**
 * Which memory each number in a call stands for, where the harness did not log it (`src/log/numbers.ts`): a summary's,
 * and any call whose log says nothing of them. Each is found by what was shown under it: an entry by its words, a memory
 * by the entries it held or by what it is of. One that could be two things is not guessed at.
 */

import type { Store } from "../../src/store/store.ts";
import { type Part, partIn } from "./memory-parts.ts";
import { partsOf } from "./sent-parts.ts";
import type { Numbered } from "./types.ts";

const said = (of: Part, name: string): string => of.attributes.find(([one]) => one === name)?.[1] ?? "";
const idOf = (of: Part): string => said(of, "id") || said(of, "handle") || said(of, "ref");
const wordsOf = (of: Part): string => of.holds.filter((one) => typeof one === "string").join("");
const same = (words: string): string => words.replace(/\s+/g, " ").trim();
/** Attributes of a drawing, and ties: not what a memory is of. */
const NOT_ITS_OWN = /^(id|handle|ref|shown|from|continue|differ|exception|settle|change|add|link|repeat)|^(start|end)$/;

/** The numbers in all that a call was sent. */
export function numberedIn(sent: unknown, store: Store): Numbered {
  const tops = partsOf(sent).flatMap(({ text }) => (/<(memory|entry|stretch)\b/.test(text) ? elementsIn(text) : []));
  const entries = new Map<string, Set<string>>();
  for (const { id, words } of store.query<{ id: string; words: string }, []>("SELECT id, words FROM entries").all()) {
    add(entries, same(words), id);
  }
  const holding = new Map<string, Set<string>>();
  for (const { entry, memory } of store
    .query<{ entry: string; memory: string }, []>(
      `SELECT v.id AS entry, v.memory_id AS memory FROM v_entries_in_memories v
       JOIN memories m ON m.id = v.memory_id WHERE m.visible = 1`,
    )
    .all()) {
    add(holding, entry, memory);
  }
  const memories = store
    .query<{ id: string; attributes: string; region: number | null }, []>(
      "SELECT id, attributes, region_number AS region FROM memories WHERE visible = 1",
    )
    .all();
  const regionOf = new Map(memories.map((one) => [one.id, one.region]));
  const ownOf = new Map(memories.map((one) => [one.id, ownIn(Object.entries(JSON.parse(one.attributes) as object))])); // cast: the store's own JSON

  const found = new Map<string, Set<string>>();
  /** the entries written out, each with what it could be */
  const could = new Map<string, Set<string>>();
  const all = tops.flatMap(within);
  for (const one of all) {
    if (one.tag === "entry" && wordsOf(one) !== "") {
      could.set(idOf(one), entries.get(same(wordsOf(one))) ?? new Set());
    }
  }

  for (const one of all) {
    if (one.tag === "memory") {
      const held = one.holds.flatMap((part) => (typeof part === "string" ? [] : within(part)));
      const best = mostHeld(
        held.filter((part) => part.tag === "entry" && said(part, "ref") === "").map(idOf),
        could,
        holding,
      );
      const own = ownIn(one.attributes);
      const alike = own === "" ? [] : [...ownOf].filter(([, its]) => its === own).map(([id]) => id);
      const both = best.filter((id) => alike.includes(id));
      narrow(found, idOf(one), both.length > 0 ? both : best.length > 0 ? best : alike);
    }
    if (one.tag === "stretch" || one.tag === "recent_history") {
      // (a stretch says its regions' numbers in order, and gives their entries one after another)
      const numbers = (said(one, "ids") || said(one, "handles")).split(/, ?/).filter(Boolean);
      const regions = new Set(
        within(one)
          .filter((part) => part.tag === "entry" && said(part, "from") === "")
          .flatMap((part) => {
            const ids = could.get(idOf(part));
            return ids?.size === 1
              ? [...ids].flatMap((id) => [...(holding.get(id) ?? [])].filter((id) => regionOf.get(id) != null))
              : [];
          }),
      );
      const inOrder = [...regions].toSorted((a, b) => (regionOf.get(a) ?? 0) - (regionOf.get(b) ?? 0));
      if (inOrder.length === numbers.length) {
        numbers.forEach((number, n) => {
          narrow(found, number, [inOrder[n] ?? ""]);
        });
      }
    }
  }

  const numbered: Numbered = {};
  for (const [number, ids] of found) {
    const [only] = ids;
    if (ids.size === 1 && only !== undefined) {
      numbered[number] = { memory: only, entry: null };
    }
  }
  for (const [number, ids] of could) {
    const [only] = ids;
    const memory = ids.size === 1 ? [...(holding.get(only ?? "") ?? [])][0] : undefined;
    if (memory !== undefined) {
      numbered[number] = { memory, entry: only ?? null };
    }
  }
  return numbered;
}

/** The memories that hold the most of these entries. */
function mostHeld(numbers: string[], could: Map<string, Set<string>>, holding: Map<string, Set<string>>): string[] {
  const counts = new Map<string, number>();
  for (const number of numbers) {
    const memories = new Set([...(could.get(number) ?? [])].flatMap((id) => [...(holding.get(id) ?? [])]));
    for (const memory of memories) {
      counts.set(memory, (counts.get(memory) ?? 0) + 1);
    }
  }
  const most = Math.max(0, ...counts.values());
  return [...counts].filter(([, n]) => n === most).map(([id]) => id);
}

const ownIn = (attributes: [string, unknown][]): string =>
  attributes
    .filter(([name]) => !NOT_ITS_OWN.test(name))
    .map(([name, value]) => `${name}=${same(String(value))}`)
    .toSorted()
    .join("\n");
const within = (of: Part): Part[] => [of, ...of.holds.flatMap((one) => (typeof one === "string" ? [] : within(one)))];
function add(to: Map<string, Set<string>>, key: string, value: string): void {
  const had = to.get(key);
  if (had === undefined) {
    to.set(key, new Set([value]));
  } else {
    had.add(value);
  }
}
/** What a number could be, by every place it is shown: what all of them allow. */
function narrow(found: Map<string, Set<string>>, number: string, ids: string[]): void {
  const had = found.get(number);
  const both = had === undefined ? new Set(ids) : had.intersection(new Set(ids));
  if (ids.length > 0) {
    found.set(number, both);
  }
}

/** The memory elements in a text, which may have others round them. */
function elementsIn(text: string): Part[] {
  const whole = partIn(text);
  return whole === null ? [] : [whole];
}

/** The memories to open for these numbers, by the store's ids they stand for. */
export function opensAs(numbers: Map<string, string>, store: Store): Numbered {
  const holder = store.query<{ memory: string }, [string]>(
    `SELECT v.memory_id AS memory FROM v_entries_in_memories v JOIN memories m ON m.id = v.memory_id
     WHERE v.id = ? AND m.visible = 1 ORDER BY v.joined LIMIT 1`,
  );
  const opens: Numbered = {};
  for (const [number, id] of numbers) {
    const isEntry = number.startsWith("E");
    const memory = isEntry ? holder.get(id)?.memory : id;
    if (memory !== undefined) {
      opens[number] = { memory, entry: isEntry ? id : null };
    }
  }
  return opens;
}
