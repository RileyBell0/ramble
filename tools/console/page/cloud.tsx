/** What is lit on the map with a see-through shape round it, red where the looking began and yellow farthest from it. */

import { useFrame } from "@react-three/fiber";
import { type RefObject, useEffect, useMemo, useRef } from "react";
import {
  BackSide,
  Color,
  Data3DTexture,
  FloatType,
  GLSL3,
  LinearFilter,
  RedFormat,
  ShaderMaterial,
  Vector3,
} from "three";
import { type Shape, type Spot, shapeOf } from "./cloud-shape.ts";
import { FAR_COLOURS } from "./map-look.ts";

/** Seconds from one shape to the next: where other things are lit, and where the same ones have only moved. */
const TO_ANOTHER = 0.45;
const TO_MOVED = 0.3;
/** How fine a shape is, in places along a side: while things move, when many are made, and once they are still. */
const QUICK = 48;
const FINE = 112;
/** Seconds without a move after which they are still. */
const AT_REST = 0.3;

const VERTEX = `
uniform vec3 middle; uniform float half_; out vec3 at;
void main() { at = position * half_ + middle; gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0); }`;
/** A line of sight through the box, a step at a time: a skin where it goes in or out, brighter where it faces the light
 * and more solid at its edge, and a little colour all the way through. */
const FRAGMENT = `
precision highp float; precision highp sampler3D;
in vec3 at; out vec4 colour;
uniform sampler3D solidA, solidB, farA, farB;
uniform vec4 boxA, boxB; // the middle of each, and half its width
uniform vec3 middle, ramp[4]; uniform float half_, turned, reach;
const float LEVEL = 0.3, THICK = 1.0, SKIN = 0.2; const int STEPS = 72;
float in_(sampler3D of, vec4 box, vec3 p, float outside) {
  vec3 q = (p - box.xyz) / (2.0 * box.w) + 0.5;
  return any(lessThan(q, vec3(0.0))) || any(greaterThan(q, vec3(1.0))) ? outside : texture(of, q).r;
}
float solid(vec3 p) { return turned >= 1.0 ? in_(solidB, boxB, p, 0.0) : mix(in_(solidA, boxA, p, 0.0), in_(solidB, boxB, p, 0.0), turned); }
vec3 paint(vec3 p) {
  float a = in_(solidA, boxA, p, 0.0) * (1.0 - turned), b = in_(solidB, boxB, p, 0.0) * turned;
  float d = clamp((a * in_(farA, boxA, p, 3.0) + b * in_(farB, boxB, p, 3.0)) / max(a + b, 1e-5), 0.0, 3.0);
  return d < 1.0 ? mix(ramp[0], ramp[1], d) : d < 2.0 ? mix(ramp[1], ramp[2], d - 1.0) : mix(ramp[2], ramp[3], d - 2.0);
}
vec3 slope(vec3 p) {
  vec2 e = vec2(0.02 * reach, 0.0);
  return vec3(solid(p + e.xyy) - solid(p - e.xyy), solid(p + e.yxy) - solid(p - e.yxy), solid(p + e.yyx) - solid(p - e.yyx));
}
void main() {
  vec3 dir = normalize(at - cameraPosition);
  vec3 a = (middle - half_ - cameraPosition) / dir, b = (middle + half_ - cameraPosition) / dir;
  vec3 lo = min(a, b), hi = max(a, b);
  float from = max(max(lo.x, lo.y), max(lo.z, 0.0)), till = min(hi.x, min(hi.y, hi.z));
  if (till <= from) discard;
  float go = (till - from) / float(STEPS), through = 1.0, was = 0.0; vec3 sum = vec3(0.0);
  for (int n = 0; n < STEPS; n++) {
    float t = from + (float(n) + 0.5) * go; vec3 p = cameraPosition + dir * t; float now = solid(p) - LEVEL;
    if (n > 0 && (now > 0.0) != (was > 0.0)) {
      // (where it passes the level, looked for once more between the two)
      float back = now / (now - was); vec3 on = p - dir * go * back; float there = solid(on) - LEVEL;
      on += dir * go * ((there > 0.0) == (now > 0.0) ? -(1.0 - back) * there / (there - was) : back * there / (there - now));
      vec3 out_ = -normalize(slope(on) + 1e-6);
      float take = clamp(SKIN * (0.35 + 1.1 * pow(1.0 - abs(dot(out_, dir)), 1.6)), 0.0, 0.9);
      float light = 0.74 + 0.34 * max(dot(out_, normalize(vec3(0.0, 0.9, 0.0) - dir)), 0.0);
      sum += through * take * paint(on) * light; through *= 1.0 - take;
    }
    if (now > 0.0) { float take = 1.0 - exp(-THICK * go / reach); sum += through * take * paint(p); through *= 1.0 - take; }
    if (through < 0.02) break;
    was = now;
  }
  if (through > 0.997) discard;
  colour = linearToOutputTexel(vec4(sum / (1.0 - through), 1.0 - through));
}`;

const textureOf = ({ of, wide }: Shape["solid"]): Data3DTexture => {
  const made = new Data3DTexture(of, wide, wide, wide);
  Object.assign(made, { format: RedFormat, type: FloatType, unpackAlignment: 1, needsUpdate: true });
  Object.assign(made, { minFilter: LinearFilter, magFilter: LinearFilter });
  return made;
};
type Drawn = { solid: Data3DTexture; far: Data3DTexture; middle: Vector3; half: number; empty: boolean };
const drawnOf = (shape: Shape | null): Drawn => {
  const none = { of: new Float32Array(1), wide: 1 };
  const { middle = [0, 0, 0] as const, half = 1, solid = none, far = none } = shape ?? {};
  return { solid: textureOf(solid), far: textureOf(far), middle: new Vector3(...middle), half, empty: shape === null };
};
const dispose = ({ solid, far }: Drawn): void => {
  solid.dispose();
  far.dispose();
};

/** The shape gone from, the one gone to, and what that one is of. */
type Shown = { from: Drawn; to: Drawn; began: number; takes: number; of: unknown; at: number; fine: boolean };

type CloudGiven = {
  /** where each thing lit is now */
  spots: () => Spot[];
  /** the two ends of each tie between them, by their places in it */
  ties: readonly (readonly [number, number])[];
  /** counted up as things move */
  moved: RefObject<number>;
  /** how far out most things on the map stand */
  reach: RefObject<{ most: number }>;
};
/** One shape is made at a time, and gone to from the last before another is: so it flows, and never jumps. */
export function Cloud({ spots, ties, moved, reach }: CloudGiven) {
  const material = useMemo(
    () =>
      new ShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        side: BackSide,
        uniforms: {
          ramp: { value: FAR_COLOURS.map((one) => new Color(one)) },
          ...{ solidA: { value: null }, solidB: { value: null }, farA: { value: null }, farB: { value: null } },
          ...{ boxA: { value: [0, 0, 0, 1] }, boxB: { value: [0, 0, 0, 1] }, middle: { value: new Vector3() } },
          ...{ half_: { value: 1 }, turned: { value: 1 }, reach: { value: 1 } },
        },
      }),
    [],
  );
  const shown = useRef<Shown | null>(null);
  const last = useRef({ moved: moved.current, at: 0 });
  useEffect(
    () => () => {
      material.dispose();
      if (shown.current !== null) {
        dispose(shown.current.from);
        dispose(shown.current.to);
        shown.current = null;
      }
    },
    [material],
  );
  useFrame(() => {
    const now = performance.now() / 1000;
    const had = shown.current;
    const far = reach.current.most * 1.25;
    if (last.current.moved !== moved.current) {
      last.current = { moved: moved.current, at: now };
    }
    const still = now - last.current.at > AT_REST;
    const isOld = had === null || had.of !== ties || had.at !== moved.current || (still && !had.fine);
    if (isOld && (had === null || now - had.began >= had.takes)) {
      const to = drawnOf(shapeOf(spots(), ties, far, still ? FINE : QUICK));
      if (had !== null) {
        dispose(had.from);
      }
      shown.current = {
        ...{ from: had?.to ?? drawnOf(null), to, of: ties, at: moved.current, fine: still },
        ...{ began: performance.now() / 1000, takes: had?.of === ties ? TO_MOVED : TO_ANOTHER },
      };
    }
    if (shown.current === null) {
      return;
    }
    const { from, to, began, takes } = shown.current;
    const box = ({ middle: { x, y, z }, half }: Drawn): number[] => [x, y, z, half];
    // the cube round both
    const both = [from, to].filter((one) => !one.empty);
    const lo = new Vector3(1, 1, 1).multiplyScalar(Number.POSITIVE_INFINITY);
    const hi = lo.clone().negate();
    for (const { middle, half } of both) {
      lo.min(middle.clone().subScalar(half));
      hi.max(middle.clone().addScalar(half));
    }
    material.visible = both.length > 0;
    const values = {
      ...{ solidA: from.solid, farA: from.far, boxA: box(from), solidB: to.solid, farB: to.far, boxB: box(to) },
      ...{ turned: Math.min(1, (now - began) / takes), reach: far },
      middle: lo.clone().add(hi).multiplyScalar(0.5),
      half_: Math.max(hi.x - lo.x, hi.y - lo.y, hi.z - lo.z) / 2,
    };
    for (const [name, value] of Object.entries(values)) {
      Object.assign(material.uniforms[name] ?? {}, { value });
    }
  });
  return (
    <mesh material={material} renderOrder={5} frustumCulled={false}>
      <boxGeometry args={[2, 2, 2]} />
    </mesh>
  );
}
