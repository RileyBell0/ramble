/**
 * How the map is laid out: ForceAtlas2 (Jacomy, Venturini, Heymann and Bastian, 2014; the layout Gephi uses), in three
 * dimensions, as one d3 force.
 *
 * Each ball pushes the others away by how many ties it has, so what is much tied to spreads its own around it and is not
 * drawn into a knot; each tie pulls its ends together, the harder the longer it is; and all are drawn to the middle, so
 * nothing drifts off. Each ball's step is shorter the more its force swings about, so the whole comes to rest.
 */

import { octree } from "d3-octree";

export type Ball = { x?: number; y?: number; z?: number };
/** `pull`: how hard, beside the rest. */
export type Pull = { source: number; target: number; pull: number };

/** The push against the pull: how far apart things stand. */
const PUSH = 6;
const TO_THE_MIDDLE = 0.05;
/** How much swinging is let be: lower is slower and steadier. */
const JITTER = 0.3;
/** Balls far off push as one: those in a box whose width over its distance is under this. */
const COARSE = 1.2;
/** The farthest a ball goes in a step, as a share of how far out the middle one of them is. */
const LONGEST_STEP = 0.05;

/** A box of the tree, with the mass in it and where its middle is: eight more in it, or (`length` undefined) one ball and
 * any others at the very same place. */
type Box = {
  mass: number;
  cx: number;
  cy: number;
  cz: number;
  wide: number;
  length?: number;
  data?: number;
  next?: Box;
};
type Boxes = Box & (Box | undefined)[];

/** `spread`: how many times as wide as usual it all stands. (The push falls off with distance and both pulls grow with
 * it, so a push `spread` squared as hard comes to rest in the very same shape, `spread` times as big.) */
export function atlas(pulls: readonly Pull[], spread: () => number = () => 1) {
  let balls: Ball[] = [];
  let mass = new Float64Array();
  let place = new Float64Array(); // x, y and z of each, in turn
  let force = new Float64Array();
  let before = new Float64Array(); // the forces of the step before
  let speed = 1;
  let efficiency = 1;

  const p = (n: number): number => place[n] ?? 0;
  const f = (n: number): number => force[n] ?? 0;
  const b = (n: number): number => before[n] ?? 0;
  const m = (ball: number): number => mass[ball] ?? 1;
  const add = (ball: number, x: number, y: number, z: number): void => {
    force[3 * ball] = f(3 * ball) + x;
    force[3 * ball + 1] = f(3 * ball + 1) + y;
    force[3 * ball + 2] = f(3 * ball + 2) + z;
  };

  /** Every ball in a tree of boxes, each box with the mass in it and its middle. */
  function boxed(): Box | null {
    const tree = octree(
      balls.map((_, ball) => ball),
      (ball) => p(3 * ball),
      (ball) => p(3 * ball + 1),
      (ball) => p(3 * ball + 2),
    );
    let root: Box | null = null;
    // (from the smallest up, so the last is the whole)
    tree.visitAfter((node, x0, _y0, _z0, x1) => {
      const box = node as Boxes; // cast: the tree's own nodes, which the sums are written onto
      box.mass = 0;
      if (box.length === undefined) {
        // (its place as it is, not worked out: a hair's difference, and a ball would push itself)
        const ball = box.data ?? 0;
        box.cx = p(3 * ball);
        box.cy = p(3 * ball + 1);
        box.cz = p(3 * ball + 2);
        for (let leaf: Box | undefined = box; leaf !== undefined; leaf = leaf.next) {
          box.mass += m(leaf.data ?? 0);
        }
      } else {
        let x = 0;
        let y = 0;
        let z = 0;
        for (const inner of box) {
          if (inner !== undefined) {
            box.mass += inner.mass;
            x += inner.mass * inner.cx;
            y += inner.mass * inner.cy;
            z += inner.mass * inner.cz;
          }
        }
        box.cx = x / box.mass;
        box.cy = y / box.mass;
        box.cz = z / box.mass;
      }
      box.wide = (x1 - x0) ** 2;
      root = box;
    });
    return root;
  }

  /** (one loop with nothing made in it: it runs for every ball against every box near it) */
  function push(): void {
    const root = boxed();
    const hard = PUSH * spread() ** 2;
    const waiting: Box[] = [];
    for (let ball = 0; ball < balls.length; ball += 1) {
      const bx = p(3 * ball);
      const by = p(3 * ball + 1);
      const bz = p(3 * ball + 2);
      let fx = 0;
      let fy = 0;
      let fz = 0;
      let box: Box | undefined = root ?? undefined;
      while (box !== undefined) {
        const x = bx - box.cx;
        const y = by - box.cy;
        const z = bz - box.cz;
        const far = x * x + y * y + z * z;
        if (box.length !== undefined && (far === 0 || box.wide / far >= COARSE ** 2)) {
          for (let n = 0; n < 8; n += 1) {
            const inner = (box as Boxes)[n]; // cast: it has a length, so it is a box of boxes
            if (inner !== undefined) {
              waiting.push(inner);
            }
          }
        } else if (far > 0) {
          const k = box.mass / far;
          fx += x * k;
          fy += y * k;
          fz += z * k;
        } else if (box.mass > m(ball)) {
          // (others at the very same place: parted along x)
          fx += 0.01 * (box.mass - m(ball)) * (ball % 2 === 0 ? 1 : -1);
        }
        box = waiting.pop();
      }
      const k = hard * m(ball);
      add(ball, k * fx, k * fy, k * fz);
    }
  }

  function pull(): void {
    for (const { source, target, pull: k } of pulls) {
      const x = k * (p(3 * target) - p(3 * source));
      const y = k * (p(3 * target + 1) - p(3 * source + 1));
      const z = k * (p(3 * target + 2) - p(3 * source + 2));
      add(source, x, y, z);
      add(target, -x, -y, -z);
    }
    for (const ball of balls.keys()) {
      const k = -TO_THE_MIDDLE * m(ball);
      add(ball, k * p(3 * ball), k * p(3 * ball + 1), k * p(3 * ball + 2));
    }
  }

  /** How much a ball's force turned since the step before. */
  const swinging = (ball: number): number =>
    m(ball) *
    Math.hypot(b(3 * ball) - f(3 * ball), b(3 * ball + 1) - f(3 * ball + 1), b(3 * ball + 2) - f(3 * ball + 2));

  /** The speed of all: raised while the forces hold their way, lowered while they swing. */
  function adapt(): void {
    let swung = 0;
    let held = 0;
    for (const ball of balls.keys()) {
      swung += swinging(ball);
      held +=
        0.5 *
        m(ball) *
        Math.hypot(b(3 * ball) + f(3 * ball), b(3 * ball + 1) + f(3 * ball + 1), b(3 * ball + 2) + f(3 * ball + 2));
    }
    if (swung === 0 || held === 0) {
      return;
    }
    const n = balls.length;
    const usual = 0.05 * Math.sqrt(n);
    let allowed = JITTER * Math.max(Math.sqrt(usual), Math.min(10, (usual * held) / (n * n)));
    if (swung / held > 2) {
      efficiency = efficiency > 0.05 ? efficiency * 0.5 : efficiency;
      allowed = Math.max(allowed, JITTER);
    }
    const wanted = (allowed * efficiency * held) / swung;
    if (swung > allowed * held) {
      efficiency = efficiency > 0.05 ? efficiency * 0.7 : efficiency;
    } else if (speed < 1000) {
      efficiency *= 1.3;
    }
    speed += Math.min(wanted - speed, 0.5 * speed);
  }

  const step = (alpha: number): void => {
    if (balls.length === 0) {
      return;
    }
    for (const [n, { x = 0, y = 0, z = 0 }] of balls.entries()) {
      place.set([x, y, z], 3 * n);
    }
    [before, force] = [force, before];
    force.fill(0);
    push();
    pull();
    adapt();
    const out = balls.map((_, n) => Math.hypot(p(3 * n), p(3 * n + 1), p(3 * n + 2))).toSorted((a, c) => a - c);
    const longest = LONGEST_STEP * Math.max(1, out[Math.floor(out.length / 2)] ?? 1);
    for (const [n, ball] of balls.entries()) {
      const [x, y, z] = [f(3 * n), f(3 * n + 1), f(3 * n + 2)];
      const strength = Math.hypot(x, y, z);
      const own = (alpha * speed) / (1 + Math.sqrt((speed * swinging(n)) / spread()));
      const k = strength * own > longest ? longest / strength : own;
      ball.x = p(3 * n) + x * k;
      ball.y = p(3 * n + 1) + y * k;
      ball.z = p(3 * n + 2) + z * k;
    }
  };
  return Object.assign(step, {
    /** (d3 gives the balls as the force is set) */
    initialize(given: Ball[]): void {
      balls = given;
      mass = new Float64Array(given.length).fill(1);
      for (const { source, target } of pulls) {
        mass[source] = m(source) + 1;
        mass[target] = m(target) + 1;
      }
      place = new Float64Array(3 * given.length);
      force = new Float64Array(3 * given.length);
      before = new Float64Array(3 * given.length);
    },
  });
}
