/**
 * Plain helpers on a small weighted, undirected graph, with no knowledge of what its nodes are: Louvain's community
 * split, the modularity of a split, a rewiring that keeps every node's number of ties and every tie's weight, and a
 * leaf order from an average-linkage clustering. Hand-written (no package): each is short, the graphs they run on are
 * tens of nodes, and every draw comes from the `random` the caller hands in, so a caller with a fixed seed gets the
 * same answer every time.
 */

/** A tie between two nodes, undirected, with its weight (more than 0). */
export interface Tie {
  readonly a: string;
  readonly b: string;
  readonly weight: number;
}

const pairKey = (x: string, y: string): string => (x < y ? `${x}\u0000${y}` : `${y}\u0000${x}`);

/** The order nodes are taken in wherever an order is needed: by their names, so a caller's order does not matter. */
const byName = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);

/** A list shuffled in place by Fisher-Yates, from `random`. */
function shuffle<T>(list: T[], random: () => number): void {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const held = list[i];
    const other = list[j];
    if (held !== undefined && other !== undefined) {
      list[i] = other;
      list[j] = held;
    }
  }
}

/**
 * Louvain's split of the nodes into groups (Blondel et al. 2008): each node moves to the neighbouring group that most
 * raises modularity, the nodes in an order drawn from `random`, until none moves; then each group becomes one node and
 * it runs again, until a pass moves nothing. Nothing fixes the number of groups. A node tied to nothing stays alone.
 * Groups come back largest first, each in node-name order, ties of size broken by their first name.
 */
export function louvain(nodes: readonly string[], ties: readonly Tie[], random: () => number): string[][] {
  const sorted = [...new Set(nodes)].toSorted(byName);
  const mapping = new Map<string, string>(sorted.map((v) => [v, v])); // node -> its group's current node
  let current = sorted;
  // the current graph's ties, a self-tie keyed by its node twice (a group's inside weight after a pass)
  let edges = new Map<string, { x: string; y: string; w: number }>();
  for (const tie of ties) {
    if (tie.a === tie.b || !mapping.has(tie.a) || !mapping.has(tie.b)) {
      continue;
    }
    const [x, y] = tie.a < tie.b ? [tie.a, tie.b] : [tie.b, tie.a];
    const key = pairKey(x, y);
    const had = edges.get(key);
    edges.set(key, { x, y, w: (had?.w ?? 0) + tie.weight });
  }
  for (;;) {
    const adj = new Map<string, Map<string, number>>(current.map((v) => [v, new Map()]));
    for (const { x, y, w } of [...edges.values()].toSorted((p, q) => byName(p.x, q.x) || byName(p.y, q.y))) {
      const ax = adj.get(x);
      const ay = adj.get(y);
      if (ax === undefined || ay === undefined) {
        continue;
      }
      if (x === y) {
        ax.set(x, (ax.get(x) ?? 0) + w);
      } else {
        ax.set(y, (ax.get(y) ?? 0) + w);
        ay.set(x, (ay.get(x) ?? 0) + w);
      }
    }
    const k = new Map<string, number>();
    for (const v of current) {
      let sum = 0;
      for (const [u, w] of adj.get(v) ?? []) {
        sum += u === v ? 2 * w : w;
      }
      k.set(v, sum);
    }
    const m2 = [...k.values()].reduce((s, x) => s + x, 0);
    if (m2 === 0) {
      break;
    }
    const com = new Map<string, string>(current.map((v) => [v, v]));
    const tot = new Map<string, number>(k);
    let movedAny = false;
    let improved = true;
    while (improved) {
      improved = false;
      const order = [...current];
      shuffle(order, random);
      for (const v of order) {
        const c0 = com.get(v) ?? v;
        const kv = k.get(v) ?? 0;
        const links = new Map<string, number>();
        for (const [u, w] of adj.get(v) ?? []) {
          if (u !== v) {
            const c = com.get(u) ?? u;
            links.set(c, (links.get(c) ?? 0) + w);
          }
        }
        tot.set(c0, (tot.get(c0) ?? 0) - kv);
        let best = c0;
        let bestGain = (links.get(c0) ?? 0) - ((tot.get(c0) ?? 0) * kv) / m2;
        for (const [c, w] of links) {
          const gain = w - ((tot.get(c) ?? 0) * kv) / m2;
          if (gain > bestGain + 1e-12) {
            best = c;
            bestGain = gain;
          }
        }
        com.set(v, best);
        tot.set(best, (tot.get(best) ?? 0) + kv);
        if (best !== c0) {
          improved = true;
          movedAny = true;
        }
      }
    }
    if (!movedAny) {
      break;
    }
    for (const [node, at] of mapping) {
      mapping.set(node, com.get(at) ?? at);
    }
    const next = new Map<string, { x: string; y: string; w: number }>();
    for (const { x, y, w } of edges.values()) {
      const cx = com.get(x) ?? x;
      const cy = com.get(y) ?? y;
      const [a, b] = cx <= cy ? [cx, cy] : [cy, cx];
      const key = a === b ? `${a}\u0000${a}` : pairKey(a, b);
      next.set(key, { x: a, y: b, w: (next.get(key)?.w ?? 0) + w });
    }
    const shrunk = [...new Set(com.values())].toSorted(byName);
    if (shrunk.length === current.length) {
      break; // moves that merged nothing: the split stands (a guard; modularity rose, so it is not reached)
    }
    current = shrunk;
    edges = next;
  }
  const groups = new Map<string, string[]>();
  for (const node of sorted) {
    const at = mapping.get(node) ?? node;
    groups.set(at, [...(groups.get(at) ?? []), node]);
  }
  return [...groups.values()].toSorted((p, q) => q.length - p.length || byName(p[0] ?? "", q[0] ?? ""));
}

/** The modularity of a split (Newman): the share of tie weight inside groups less what chance would put there. 0
 * where there is no tie. Ties to a node in no group count as outside every group. */
export function modularity(groups: readonly (readonly string[])[], ties: readonly Tie[]): number {
  const groupOf = new Map<string, number>();
  groups.forEach((group, i) => {
    for (const node of group) {
      groupOf.set(node, i);
    }
  });
  const m = ties.reduce((sum, tie) => sum + tie.weight, 0);
  if (m === 0) {
    return 0;
  }
  let inside = 0;
  const total = new Map<number, number>();
  for (const tie of ties) {
    const ga = groupOf.get(tie.a);
    const gb = groupOf.get(tie.b);
    if (ga !== undefined) {
      total.set(ga, (total.get(ga) ?? 0) + tie.weight);
    }
    if (gb !== undefined) {
      total.set(gb, (total.get(gb) ?? 0) + tie.weight);
    }
    if (ga !== undefined && ga === gb) {
      inside += tie.weight;
    }
  }
  let chance = 0;
  for (const t of total.values()) {
    chance += (t / (2 * m)) ** 2;
  }
  return inside / m - chance;
}

/**
 * The same ties rewired at random by double swaps (a-b, c-d to a-d, c-b), ten tries a tie: every node keeps its number
 * of ties, every tie its weight; only who is tied to whom changes. A swap that would tie a node to itself or make a tie
 * that is already there is passed over. Each tie is taken with its ends in name order first, so which way round a tie
 * is handed changes nothing (nor does the order of the ties).
 */
export function rewired(ties: readonly Tie[], random: () => number): Tie[] {
  const edges = ties
    .map((tie): [string, string, number] => (tie.a < tie.b ? [tie.a, tie.b, tie.weight] : [tie.b, tie.a, tie.weight]))
    .toSorted((p, q) => byName(pairKey(p[0], p[1]), pairKey(q[0], q[1])));
  const have = new Set(edges.map(([a, b]) => pairKey(a, b)));
  const m = edges.length;
  for (let round = 0; round < 10 * m; round += 1) {
    const i = Math.floor(random() * m);
    const j = Math.floor(random() * m);
    if (i === j) {
      continue;
    }
    const first = edges[i];
    const second = edges[j];
    if (first === undefined || second === undefined) {
      continue;
    }
    const [a, b, wa] = first;
    let [c, d] = second;
    const wb = second[2];
    if (random() < 0.5) {
      [c, d] = [d, c];
    }
    if (new Set([a, b, c, d]).size < 4) {
      continue;
    }
    const n1 = pairKey(a, d);
    const n2 = pairKey(c, b);
    if (have.has(n1) || have.has(n2)) {
      continue;
    }
    have.delete(pairKey(a, b));
    have.delete(pairKey(c, d));
    have.add(n1);
    have.add(n2);
    edges[i] = [a, d, wa];
    edges[j] = [c, b, wb];
  }
  return edges.map(([a, b, weight]) => ({ a, b, weight }));
}

/**
 * The nodes in a leaf order by tie weight: average-linkage agglomeration (the two clusters with the most weight between
 * them per pair of nodes are joined first, the first such pair in the order the clusters were made where two are
 * level); at each join the four ways of putting the two runs end to end are tried, and the one with most weight between
 * the nodes that come to touch (two either side of the join) is kept, the first of them where two are level.
 */
export function leafOrder(nodes: readonly string[], ties: readonly Tie[]): string[] {
  const weight = new Map<string, number>();
  for (const tie of ties) {
    const key = pairKey(tie.a, tie.b);
    weight.set(key, (weight.get(key) ?? 0) + tie.weight);
  }
  const w = (x: string | undefined, y: string | undefined): number =>
    x === undefined || y === undefined || x === y ? 0 : (weight.get(pairKey(x, y)) ?? 0);
  const clusters = new Map<number, string[]>();
  [...new Set(nodes)].toSorted(byName).forEach((node, i) => {
    clusters.set(i, [node]);
  });
  let next = clusters.size;
  const sim = (p: readonly string[], q: readonly string[]): number => {
    let sum = 0;
    for (const x of p) {
      for (const y of q) {
        sum += w(x, y);
      }
    }
    return sum / (p.length * q.length);
  };
  const joinWeight = (seq: readonly string[], at: number): number => {
    let sum = 0;
    for (let i = 0; i < Math.min(2, at); i += 1) {
      for (let j = 0; j < Math.min(2, seq.length - at); j += 1) {
        sum += w(seq[at - 1 - i], seq[at + j]);
      }
    }
    return sum;
  };
  while (clusters.size > 1) {
    const keys = [...clusters.keys()].toSorted((p, q) => p - q);
    let best: [number, number] | null = null;
    let bestSim = -1;
    for (const [i, a] of keys.entries()) {
      for (const b of keys.slice(i + 1)) {
        const s = sim(clusters.get(a) ?? [], clusters.get(b) ?? []);
        if (s > bestSim) {
          best = [a, b];
          bestSim = s;
        }
      }
    }
    if (best === null) {
      break;
    }
    const first = clusters.get(best[0]) ?? [];
    const second = clusters.get(best[1]) ?? [];
    clusters.delete(best[0]);
    clusters.delete(best[1]);
    const ways: [string[], number][] = [
      [[...first, ...second], first.length],
      [[...first, ...second.toReversed()], first.length],
      [[...first.toReversed(), ...second], first.length],
      [[...second, ...first], second.length],
    ];
    let kept = ways[0]?.[0] ?? [];
    let keptWeight = Number.NEGATIVE_INFINITY;
    for (const [seq, at] of ways) {
      const joined = joinWeight(seq, at);
      if (joined > keptWeight) {
        kept = seq;
        keptWeight = joined;
      }
    }
    clusters.set(next, kept);
    next += 1;
  }
  return [...clusters.values()][0] ?? [];
}
