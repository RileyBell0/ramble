/**
 * The shape round what is lit on the map, as numbers on a grid: how solid each place is, filled in along every tie and
 * smoothed, so that it has one surface where it passes `LEVEL`; and how far each place is from where the looking
 * began, smoothed much wider, so that its colour runs evenly from one end to the other.
 */

export type Spot = { x: number; y: number; z: number; far: number };
/** A cube of the map (its middle, and half its width), and what is at each place in it, `wide` places a side. */
export type Shape = {
  middle: [number, number, number];
  half: number;
  solid: { of: Float32Array; wide: number };
  far: { of: Float32Array; wide: number };
};
type Three = [number, number, number];

/** How thick it is round a tie, how much its surface is smoothed and how much its colour is, as shares of the map's reach. */
const THICK = 0.026;
const SMOOTH = 0.036;
const WASH = 0.072;
/** How much more what is nearer counts, where near and far lie together. */
const NEARER = 9;
/** How far from its middle a filled place reaches, in the size of its bell. */
const EDGE = 2.6;

/** `ties`: the two ends of each, by their places in `spots`. `finest`: the most places along a
 * side. (null: nothing is tied to anything, so there is no shape) */
export function shapeOf(
  spots: readonly Spot[],
  ties: readonly (readonly [number, number])[],
  reach: number,
  finest: number,
): Shape | null {
  const thick = THICK * reach;
  const tied = ties.flatMap(([i, j]) => {
    const [a, b] = [spots[i], spots[j]];
    return a === undefined || b === undefined ? [] : [{ a, b }];
  });
  const ends = new Set(tied.flatMap(({ a, b }) => [a, b]));
  if (ends.size === 0) {
    return null;
  }
  const lo: Three = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const hi: Three = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const { x, y, z } of ends) {
    lo[0] = Math.min(lo[0], x);
    lo[1] = Math.min(lo[1], y);
    lo[2] = Math.min(lo[2], z);
    hi[0] = Math.max(hi[0], x);
    hi[1] = Math.max(hi[1], y);
    hi[2] = Math.max(hi[2], z);
  }
  const middle: Three = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const half = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 + EDGE * thick + 3 * SMOOTH * reach;
  // (no finer than its thickness needs)
  const wide = Math.max(8, Math.min(finest, Math.ceil((2 * half) / (thick / 2.2))));
  const coarse = Math.max(8, Math.ceil(wide / 2));

  // every end, and places along each tie as far apart as it is thick, or as the grid can tell apart; those that would
  // stand in one place of the grid, where many ties run together, are one, which counts for them all
  const cell = (2 * half) / wide;
  const apart = Math.max(thick, cell);
  const filled = new Map<number, Filled>();
  const put = (x: number, y: number, z: number, far: number): void => {
    const [i, j, k] = [x - middle[0] + half, y - middle[1] + half, z - middle[2] + half].map((one) =>
      Math.floor(one / cell),
    );
    const key = ((k ?? 0) * wide + (j ?? 0)) * wide + (i ?? 0);
    const counts = NEARER ** -far;
    const had = filled.get(key);
    if (had === undefined) {
      filled.set(key, { x, y, z, counts, far: counts * far });
    } else {
      had.counts += counts;
      had.far += counts * far;
    }
  };
  for (const { x, y, z, far } of ends) {
    put(x, y, z, far);
  }
  for (const { a, b } of tied) {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / apart);
    for (let n = 1; n < steps; n += 1) {
      const to = n / steps;
      const from = 1 - to;
      put(from * a.x + to * b.x, from * a.y + to * b.y, from * a.z + to * b.z, from * a.far + to * b.far);
    }
  }
  const all = [...filled.values()];

  const solid = new Float32Array(wide ** 3);
  fillMost(all, middle, half, wide, thick, solid);
  smooth(solid, wide, widthOf((SMOOTH * reach * wide) / (2 * half)));

  const far = new Float32Array(coarse ** 3);
  const weight = new Float32Array(coarse ** 3);
  fillSum(all, middle, half, coarse, thick, far, weight);
  const wash = widthOf((WASH * reach * coarse) / (2 * half));
  smooth(far, coarse, wash);
  smooth(weight, coarse, wash);
  for (const [n, counts] of weight.entries()) {
    far[n] = counts > 1e-9 ? (far[n] ?? 0) / counts : FARTHEST;
  }
  return { middle, half, solid: { of: solid, wide }, far: { of: far, wide: coarse } };
}
/** What is this many ties off, or more, is of one colour. */
export const FARTHEST = 3;

/** One place filled in: how much it counts towards the colour round it, and how far it is, times that. */
type Filled = { x: number; y: number; z: number; counts: number; far: number };

/** The places a spot reaches along one side, with how near it each is: 1 at the spot, less in a bell round it. */
function bellOf(at: number, size: number, wide: number, near: Float32Array): [number, number] {
  const first = Math.max(0, Math.ceil(at - size * EDGE));
  const last = Math.min(wide - 1, Math.floor(at + size * EDGE));
  for (let n = first; n <= last; n += 1) {
    near[n - first] = Math.exp(-((n - at) ** 2) / (2 * size * size));
  }
  return [first, last];
}
/** (the two that fill are apart, each with nothing made or called in its inner loop: they run for millions of places) */
function fillMost(spots: Filled[], middle: Three, half: number, wide: number, thick: number, into: Float32Array): void {
  const cell = (2 * half) / wide;
  const size = Math.max(thick / cell, 0.8);
  const across = new Float32Array(wide + 1);
  const up = new Float32Array(wide + 1);
  const deep = new Float32Array(wide + 1);
  for (const spot of spots) {
    const [x0, x1] = bellOf((spot.x - middle[0] + half) / cell - 0.5, size, wide, across);
    const [y0, y1] = bellOf((spot.y - middle[1] + half) / cell - 0.5, size, wide, up);
    const [z0, z1] = bellOf((spot.z - middle[2] + half) / cell - 0.5, size, wide, deep);
    for (let z = z0; z <= z1; z += 1) {
      for (let y = y0; y <= y1; y += 1) {
        const much = (deep[z - z0] ?? 0) * (up[y - y0] ?? 0);
        const row = (z * wide + y) * wide;
        for (let x = x0; x <= x1 && much > 0.02; x += 1) {
          const here = much * (across[x - x0] ?? 0);
          if (here > (into[row + x] ?? 0)) {
            into[row + x] = here;
          }
        }
      }
    }
  }
}
function fillSum(
  spots: Filled[],
  middle: Three,
  half: number,
  wide: number,
  thick: number,
  far: Float32Array,
  weight: Float32Array,
): void {
  const cell = (2 * half) / wide;
  const size = Math.max(thick / cell, 0.8);
  const across = new Float32Array(wide + 1);
  const up = new Float32Array(wide + 1);
  const deep = new Float32Array(wide + 1);
  for (const spot of spots) {
    const [x0, x1] = bellOf((spot.x - middle[0] + half) / cell - 0.5, size, wide, across);
    const [y0, y1] = bellOf((spot.y - middle[1] + half) / cell - 0.5, size, wide, up);
    const [z0, z1] = bellOf((spot.z - middle[2] + half) / cell - 0.5, size, wide, deep);
    for (let z = z0; z <= z1; z += 1) {
      for (let y = y0; y <= y1; y += 1) {
        const much = (deep[z - z0] ?? 0) * (up[y - y0] ?? 0);
        const row = (z * wide + y) * wide;
        for (let x = x0; x <= x1 && much > 0.02; x += 1) {
          const here = much * (across[x - x0] ?? 0);
          far[row + x] = (far[row + x] ?? 0) + here * spot.far;
          weight[row + x] = (weight[row + x] ?? 0) + here * spot.counts;
        }
      }
    }
  }
}

/** How many places to either side a running mean takes, for three of them to come near a bell this size. */
const widthOf = (size: number): number => Math.round((Math.sqrt(4 * size * size + 1) - 1) / 2);

/** Each place the mean of those near it, three times along each side. */
function smooth(field: Float32Array, wide: number, by: number): void {
  if (by < 1) {
    return;
  }
  const line = new Float32Array(wide);
  const strides: Three = [1, wide, wide * wide];
  for (const [side, step] of strides.entries()) {
    const [e, g] = [(side + 1) % 3, (side + 2) % 3];
    for (let p = 0; p < wide; p += 1) {
      for (let q = 0; q < wide; q += 1) {
        const at = p * (strides[e] ?? 0) + q * (strides[g] ?? 0);
        for (let pass = 0; pass < 3; pass += 1) {
          let sum = 0;
          for (let k = 0; k < wide; k += 1) {
            line[k] = field[at + k * step] ?? 0;
          }
          for (let k = 0; k <= Math.min(wide - 1, by); k += 1) {
            sum += line[k] ?? 0;
          }
          for (let k = 0; k < wide; k += 1) {
            field[at + k * step] = sum / (2 * by + 1);
            sum += (k + by + 1 < wide ? (line[k + by + 1] ?? 0) : 0) - (k >= by ? (line[k - by] ?? 0) : 0);
          }
        }
      }
    }
  }
}
