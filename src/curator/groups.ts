/**
 * The view in groups: the block's memories split by the ties among them, each group
 * of three or more wrapped as a `<cluster>`, the split kept only where it is clearly better than a random one with the
 * same ties (by `MARGIN` and `SPREAD`); a memory tied to more than half the rest stands first, in no group.
 * A run of experiences shown whole that follow one another is one stretch and is never split: it stands in the group of the
 * best ranked of them, whatever groups the others fell in, and a group that leaves with fewer than three is none.
 */

import { CITES, GROUPED, HOLDS, LINKED_TO, RESTS_ON, TIES_SQL } from "../store/links.ts";
import type { Store } from "../store/store.ts";
import { leafOrder, louvain, modularity, rewired, type Tie } from "./graph.ts";
import { rowsIn } from "./reads.ts";
import { mix, seeded } from "./walks.ts";

const HUB_SHARE = 0.5;
const SHUFFLES = 20;
const SEED = 7;
const SMALLEST = 3;
/** The split is kept where its modularity beats the rewired ties' mean by at least `MARGIN`, and by at least `SPREAD`
 * of their standard deviations. */
const MARGIN = 0.05;
const SPREAD = 2.5;

type Groups = Readonly<{
  order: readonly string[];
  clusters: readonly (readonly string[])[];
}>;

/** The block's memories, in its order (the best ranked first), split into groups where the split holds. `runs`: those that
 * stand together whatever their ties. */
export function groupView(
  members: readonly string[],
  ties: readonly Tie[],
  runs: readonly (readonly string[])[],
): Groups {
  const label = new Map(members.map((id, i) => [id, String(i).padStart(6, "0")]));
  const back = new Map([...label].map(([id, at]) => [at, id]));
  const to = (id: string): string => label.get(id) ?? id;
  const from = (at: string): string => back.get(at) ?? at;
  const made = byPlace(
    members.map(to),
    ties.map((tie) => ({ ...tie, a: to(tie.a), b: to(tie.b) })),
  );
  // a run goes where the best ranked in it does
  const runOf = new Map(
    runs.flatMap((run) => {
      const first = members.find((id) => run.includes(id));
      return run.map((id) => [id, { first, run }] as const);
    }),
  );
  const leads = (id: string): boolean => (runOf.get(id)?.first ?? id) === id;
  return {
    order: made.order.map(from).filter(leads),
    clusters: made.clusters
      .map((group) =>
        group
          .map(from)
          .filter(leads)
          .flatMap((id) => runOf.get(id)?.run ?? [id]),
      )
      .filter((group) => group.length >= SMALLEST),
  };
}

function byPlace(members: readonly string[], ties: readonly Tie[]): Groups {
  const ids = new Set(members);
  const named = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);
  const inView = ties
    .filter((tie) => tie.a !== tie.b && tie.weight > 0 && ids.has(tie.a) && ids.has(tie.b))
    .map((tie) => (tie.a < tie.b ? tie : { a: tie.b, b: tie.a, weight: tie.weight }))
    .toSorted((p, q) => named(p.a, q.a) || named(p.b, q.b) || p.weight - q.weight);
  const near = new Map<string, Set<string>>();
  for (const tie of inView) {
    near.set(tie.a, (near.get(tie.a) ?? new Set()).add(tie.b));
    near.set(tie.b, (near.get(tie.b) ?? new Set()).add(tie.a));
  }
  const hubs = members.filter((id) => (near.get(id)?.size ?? 0) > HUB_SHARE * (members.length - 1));
  const hubSet = new Set(hubs);
  const rest = members.filter((id) => !hubSet.has(id));
  const restSet = new Set(rest);
  const restTies = inView.filter((tie) => restSet.has(tie.a) && restSet.has(tie.b));
  const split = (of: readonly Tie[]) => {
    const groups = louvain(rest, of, seeded(SEED));
    return { groups, q: modularity(groups, of) };
  };
  const real = split(restTies);
  const chances = Array.from({ length: SHUFFLES }, (_, s) => split(rewired(restTies, seeded(mix("view groups", s)))).q);
  const chance = chances.reduce((sum, q) => sum + q, 0) / chances.length;
  const spread = Math.sqrt(chances.reduce((sum, q) => sum + (q - chance) ** 2, 0) / chances.length);
  const above = real.q - chance;
  const passed = restTies.length > 0 && above >= MARGIN && above / (spread || 1e-9) >= SPREAD;
  if (!passed || !real.groups.some((group) => group.length >= SMALLEST)) {
    return { order: members, clusters: [] };
  }
  const rank = new Map(members.map((id, i) => [id, i]));
  const rankOf = (id: string): number => rank.get(id) ?? Number.MAX_SAFE_INTEGER;
  const ordered = real.groups
    .map((group) => group.toSorted((p, q) => rankOf(p) - rankOf(q)))
    .toSorted((p, q) => rankOf(p[0] ?? "") - rankOf(q[0] ?? ""))
    .map((group) => {
      if (group.length < SMALLEST) {
        return group;
      }
      const inside = new Set(group);
      return leafOrder(
        group,
        restTies.filter((tie) => inside.has(tie.a) && inside.has(tie.b)),
      );
    });
  return {
    order: [...hubs, ...ordered.flat()],
    clusters: ordered.filter((group) => group.length >= SMALLEST),
  };
}

const pairKey = (x: string, y: string): string => (x < y ? `${x}\u0000${y}` : `${y}\u0000${x}`);

/** What joins the block's memories, each pair's weight the number of links between what they hold: an entry both
 * hold, a link from an entry of one to an entry of the other (Link's kinds, a keyed premise, what the dreamer wrote it
 * from in its place, a citation, a repeat), a link from an entry to the other memory whole, the dreamer's link between
 * the two, and a grouping both are in (themselves, or by an entry). */
export function tiesAmong(db: Store, memoryIds: readonly string[]): Tie[] {
  const sorted = (ids: readonly string[]) => [...new Set(ids)].toSorted();
  const view = new Set(memoryIds);
  const holders = new Map<string, Set<string>>();
  for (const row of rowsIn<{ memory: string; line: string }>(
    db,
    sorted(memoryIds),
    (m) => `SELECT from_id AS memory, to_id AS line FROM links
      WHERE from_id IN (${m}) AND residence = 1 AND forgetting IS NULL ORDER BY rowid`,
  )) {
    holders.set(row.line, (holders.get(row.line) ?? new Set()).add(row.memory));
  }
  const lines = sorted([...holders.keys()]);
  const weight = new Map<string, number>();
  const add = (x: string, y: string): void => {
    if (x !== y && view.has(x) && view.has(y)) {
      weight.set(pairKey(x, y), (weight.get(pairKey(x, y)) ?? 0) + 1);
    }
  };
  const addAll = (memories: Iterable<string>): void => {
    const all = [...memories].toSorted();
    for (const [i, x] of all.entries()) {
      for (const y of all.slice(i + 1)) {
        add(x, y);
      }
    }
  };
  for (const memories of holders.values()) {
    addAll(memories);
  }
  const between = [
    ...rowsIn<{ a: string; b: string }>(
      db,
      lines,
      (m) => `SELECT from_id AS a, to_id AS b FROM links
        WHERE from_id IN (${m}) AND to_is = 'entry' AND forgetting IS NULL AND from_id <> to_id
          AND (kind IN (${TIES_SQL}, '${CITES}')
            OR (kind = '${RESTS_ON}' AND json_extract(attributes, '$.how') = 'keyed'))`,
    ),
    ...rowsIn<{ a: string; b: string }>(
      db,
      lines,
      (m) => `SELECT ml.to_id AS a, json_extract(ml.attributes, '$.repeat_of') AS b FROM links ml
        WHERE ml.to_id IN (${m}) AND ml.residence = 1 AND ml.forgetting IS NULL
          AND COALESCE(json_extract(ml.attributes, '$.repeat_of'), '') <> ''`,
    ),
  ];
  for (const { a, b } of between) {
    for (const x of holders.get(a) ?? []) {
      for (const y of holders.get(b) ?? []) {
        add(x, y);
      }
    }
  }
  for (const { a, b } of rowsIn<{ a: string; b: string }>(
    db,
    lines,
    (m) => `SELECT DISTINCT from_id AS a, to_id AS b, kind FROM links
      WHERE from_id IN (${m}) AND to_is = 'memory' AND forgetting IS NULL AND kind IN (${TIES_SQL})`,
  ).concat(
    rowsIn(
      db,
      lines,
      (m) => `SELECT DISTINCT to_id AS a, from_id AS b, kind FROM links
      WHERE to_id IN (${m}) AND from_is = 'memory' AND forgetting IS NULL AND kind IN (${TIES_SQL})`,
    ),
  )) {
    for (const x of holders.get(a) ?? []) {
      add(x, b);
    }
  }
  for (const { a, b } of rowsIn<{ a: string; b: string }>(
    db,
    sorted(memoryIds),
    (m) =>
      `SELECT from_id AS a, to_id AS b FROM links WHERE from_id IN (${m}) AND kind = '${LINKED_TO}' AND forgetting IS NULL`,
  )) {
    add(a, b);
  }
  const inGrouping = `kind IN ('${HOLDS}', '${GROUPED}') AND forgetting IS NULL`;
  const groupings = rowsIn<{ id: string }>(
    db,
    sorted([...lines, ...memoryIds]),
    (m) => `SELECT DISTINCT g.id FROM links member JOIN memories g ON g.id = member.from_id AND g.visible = 0
      WHERE member.to_id IN (${m}) AND member.${inGrouping}`,
  ).map((row) => row.id);
  const members = new Map<string, Set<string>>();
  for (const row of rowsIn<{ grouping: string; is: string; id: string }>(
    db,
    sorted(groupings),
    (m) =>
      `SELECT from_id AS grouping, to_is AS "is", to_id AS id FROM links WHERE from_id IN (${m}) AND ${inGrouping}`,
  )) {
    const into = members.get(row.grouping) ?? new Set<string>();
    for (const memory of row.is === "entry" ? (holders.get(row.id) ?? []) : [row.id]) {
      if (view.has(memory)) {
        into.add(memory);
      }
    }
    members.set(row.grouping, into);
  }
  for (const memories of members.values()) {
    addAll(memories);
  }
  return [...weight]
    .toSorted((p, q) => (p[0] < q[0] ? -1 : p[0] > q[0] ? 1 : 0))
    .map(([key, w]) => {
      const [a = "", b = ""] = key.split("\u0000");
      return { a, b, weight: w };
    });
}
