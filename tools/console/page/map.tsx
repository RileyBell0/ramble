/**
 * The memory as a map in three dimensions: a shape for each memory and entry, a line for each tie, laid out by `atlas.ts`
 * so that what is tied together stands together. What is hidden is not drawn, and the layout is of everything all the
 * same, so that hiding a kind moves nothing.
 */

import { TrackballControls } from "@react-three/drei";
import { Canvas, type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { forceSimulation } from "d3-force-3d";
import { Maximize, Undo2 } from "lucide-react";
import { type ComponentRef, type RefObject, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  Color,
  type DirectionalLight,
  Fog,
  type InstancedMesh,
  Matrix4,
  Plane,
  Quaternion,
  Raycaster,
  Vector2,
  Vector3,
} from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { broughtFrom } from "../came.ts";
import type { Details, GraphLink, GraphNode, History, Through } from "../types.ts";
import { atlas } from "./atlas.ts";
import { Button, useKept } from "./bits.tsx";
import { Cloud } from "./cloud.tsx";
import { FARTHEST, type Spot } from "./cloud-shape.ts";
import { go } from "./data.ts";
import { BOTH_WAYS, FORMS, type Form, farColour, formColour, looksOf, pullOf, tieLook } from "./map-look.ts";

type Placed = GraphNode &
  Through & { x?: number; y?: number; z?: number; fx?: number | null; fy?: number | null; fz?: number | null } & {
    form: Form;
    colour: string;
  };
/** A line to draw, of one colour or from one to another (`till`). */
type Line = { from: Placed; to: Placed; kind: string; colour: string; till?: string };

/** Where each was last, so that a memory grown or looked at another time does not move what was there. */
type Places = Map<string, { x: number; y: number; z: number }>;
const places: Places = new Map();
/** The same, where the map is arranged again for each moment: apart, so that the other is as it was when gone back to. */
const placesThen: Places = new Map();
/** How far that one had come to rest when it was last moved, so that a memory grown meanwhile carries it on. */
let restingThen = 1;
/** Those moved by hand, each with where it had stood. */
const moves: Places = new Map();
/** How many times as wide as usual all those places are. */
let spreadNow = 1;
const at = ({ x = 0, y = 0, z = 0 }: Placed): Vector3 => new Vector3(x, y, z);

type Lit = Map<string, "start" | "walked">;
type Road = { start: string; ties: string[]; to: string };
/** What a look brought: those it began from, and those it walked to, with the ties it went by to each. */
function litBy(came: Details[]): { lit: Lit; roads: Road[] } {
  const roads = came.flatMap(({ memory, how, from }) => {
    const { start, via = [] } = (from ?? {}) as { start?: { id: string }; via?: string[] }; // cast: as the curator logs it
    return how === "root" || start === undefined ? [] : [{ start: start.id, ties: via, to: String(memory) }];
  });
  const { memories, starts } = broughtFrom(came);
  const lit: Lit = new Map(memories.map((id) => [id, "walked"]));
  for (const start of starts) {
    lit.set(start, "start");
  }
  return { lit, roads };
}

/** The store laid out: every ball with its place, moved a few steps a frame until it is still. It is of all the memory
 * has ever held, so that looking at another time moves nothing; or (`steps`) of what was there after so many of them.
 * `same`: it is the moment that was laid out last, of a memory grown since, which is carried on and not begun again. */
function laidOut(history: History, steps: number | null, same: boolean) {
  const graph =
    steps === null
      ? history
      : { nodes: history.nodes.filter(thereAt(steps)), links: history.links.filter(thereAt(steps)) };
  const kept = steps === null ? places : placesThen;
  // (what is moved by hand stays there, but where the map is arranged for each moment it is for that moment alone)
  const byHand: Places = steps === null ? moves : new Map();
  const looks = looksOf(graph);
  const nodes = graph.nodes.map((one): Placed => {
    const { form = "dot", colour = "" } = looks.get(one.id) ?? {};
    const place = kept.get(one.id) ?? places.get(one.id);
    const held = byHand.has(one.id) && place !== undefined ? { fx: place.x, fy: place.y, fz: place.z } : {};
    return { ...one, form, colour, ...place, ...held };
  });
  const byId = new Map(nodes.map((one) => [one.id, one]));
  const known = nodes.filter((one) => one.x !== undefined).length / Math.max(1, nodes.length);
  // (one new to a map already laid out begins beside what it is tied to)
  if (known > 0) {
    for (const { from, to } of graph.links) {
      const [a, b] = [byId.get(from), byId.get(to)];
      for (const [placed, not] of [
        [a, b],
        [b, a],
      ]) {
        if (placed?.x !== undefined && not !== undefined && not.x === undefined) {
          const { x, y, z } = at(placed).add(new Vector3().randomDirection().multiplyScalar(8));
          Object.assign(not, { x, y, z });
        }
      }
    }
  }
  const index = new Map(nodes.map((one, n) => [one.id, n]));
  const pulls = graph.links.flatMap(({ from, to, kind }) => {
    const [source, target] = [index.get(from), index.get(to)];
    return source === undefined || target === undefined || source === target
      ? []
      : [{ source, target, pull: pullOf(kind) }];
  });
  const simulation = forceSimulation(nodes, 3)
    .force(
      "atlas",
      atlas(pulls, () => spreadNow),
    )
    .alpha(steps === null ? (known > 0.8 ? 0.1 : 1) : same ? Math.max(restingThen, STILL) : 1)
    .stop();
  // (arranged for a moment, it goes there slowly enough to be followed)
  return { nodes, byId, simulation, kept, byHand, most: steps === null ? Number.POSITIVE_INFINITY : GLIDE };
}

/** Whether a thing was there after so many of the steps. */
const thereAt =
  (steps: number) =>
  ({ came, went }: Through): boolean =>
    came < steps && (went === null || went >= steps);

/** What was there after so many of the steps. */
function thereAfter(history: History, laid: ReturnType<typeof laidOut>, steps: number) {
  const there = thereAt(steps);
  const links = history.links.filter(there);
  const sizes = new Map<string, number>();
  for (const { from, to } of links) {
    sizes.set(from, (sizes.get(from) ?? 0) + 1);
    sizes.set(to, (sizes.get(to) ?? 0) + 1);
  }
  // (an entry in no memory has nothing to stand beside)
  const nodes = laid.nodes.filter((one) => there(one) && (one.is === "memory" || sizes.has(one.id)));
  // the memories an entry is in, its own first: a grouping only gathers it
  const holders = new Map<string, string[]>();
  for (const { from, to, kind } of links) {
    if (kind === "holds") {
      const had = holders.get(to) ?? [];
      holders.set(to, laid.byId.get(from)?.form === "diamond" ? [...had, from] : [from, ...had]);
    }
  }
  return { nodes, links, sizes, holders };
}

const NONE: Line[] = [];
/** `steps`: how many of the times the memory was written to have been, at the moment looked at. */
type Given = {
  history: History;
  steps: number;
  picked: string | null;
  /** what is lit: what one look brought (`oneLook`), or (`follow`) what the thinker had in front of it then */
  came: Details[];
  oneLook: boolean;
  follow: boolean;
  setFollow: (to: boolean) => void;
};

export default function MemoryMap({ history, steps, picked, came, oneLook, follow, setFollow }: Given) {
  const [over, setOver] = useState<Placed | null>(null);
  /** the kinds of thing and of tie not drawn */
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [fits, setFits] = useState(0);
  /** counted up as things are moved by hand or put back */
  const [handled, setHandled] = useState(0);
  const labels = useRef<HTMLDivElement>(null);
  /** whether the names are drawn (not kept: they are back when the map is next opened) */
  const [names, setNames] = useState(true);
  // (a slider moves on while the map is drawn)
  const upTo = useDeferredValue(steps);
  const [again, setAgain] = useKept("map again", "no");
  const arranged = again === "yes" ? upTo : null;
  const last = useRef<{ history: History; arranged: number | null } | null>(null);
  const laid = useMemo(() => {
    const same = last.current !== null && last.current.arranged === arranged && last.current.history !== history;
    last.current = { history, arranged };
    return laidOut(history, arranged, same);
  }, [history, arranged]);
  const there = useMemo(() => thereAfter(history, laid, upTo), [history, laid, upTo]);
  const [bodySize, setBodySize] = useKept("map shapes", "1");
  const [lineSize, setLineSize] = useKept("map lines", "1");
  const [spread, setSpread] = useKept("map spread", "1");
  const { lit, roads } = useMemo(() => litBy(came), [came]);
  const [cloud, setCloud] = useKept("map cloud", "yes");
  const centre = over?.id ?? picked;
  // how many ties each thing lit is from where the looking began, by the ties between them alone
  const far = useMemo(() => {
    const within = new Map([...lit.keys()].filter((id) => laid.byId.has(id)).map((id): [string, string[]] => [id, []]));
    for (const { from, to } of there.links) {
      if (from !== to) {
        const [a, b] = [within.get(from), within.get(to)];
        if (a !== undefined && b !== undefined) {
          a.push(to);
          b.push(from);
        }
      }
    }
    const found = new Map([...within.keys()].filter((id) => lit.get(id) === "start").map((id) => [id, 0]));
    // (what is found is gone on from in its turn)
    for (const [id, n] of found) {
      for (const next of within.get(id) ?? []) {
        if (!found.has(next)) {
          found.set(next, Math.min(FARTHEST, n + 1));
        }
      }
    }
    return new Map([...within.keys()].map((id) => [id, found.get(id) ?? FARTHEST]));
  }, [lit, laid, there]);

  const { shown, lines } = useMemo(() => {
    const shown = there.nodes.filter((one) => !hidden.has(one.kind));
    const ids = new Set(shown.map((one) => one.id));
    const end = (id: string): Placed | undefined =>
      laid.byId.get(
        ids.has(id) ? id : hidden.has("entry") ? (there.holders.get(id)?.find((one) => ids.has(one)) ?? "") : "",
      );
    const lines = new Map<string, Line>();
    for (const { from: a, to: b, kind } of there.links) {
      const [from, to] = [end(a), end(b)];
      if (!hidden.has(`tie ${kind}`) && from !== undefined && to !== undefined && from !== to) {
        lines.set(`${from.id} ${to.id} ${kind}`, { from, to, kind, colour: tieLook(kind).colour });
      }
    }
    return { shown, lines: [...lines.values()] };
  }, [laid, there, hidden]);
  // the ties of what is pointed at or picked, and what they run to
  const bold = useMemo(
    () => (centre === null ? NONE : lines.filter(({ from, to }) => from.id === centre || to.id === centre)),
    [lines, centre],
  );
  const near = useMemo(() => new Set(bold.flatMap(({ from, to }) => [from.id, to.id])), [bold]);

  // the ties between things lit, each from its one end's colour to its other's
  const litLines = useMemo(
    () =>
      lines.flatMap((line): Line[] => {
        const [a, b] = [far.get(line.from.id), far.get(line.to.id)];
        return a === undefined || b === undefined ? [] : [{ ...line, colour: farColour(a), till: farColour(b) }];
      }),
    [lines, far],
  );
  const memories = useMemo(() => there.nodes.filter((one) => one.is === "memory").length, [there]);
  const litMemories = useMemo(
    () => [...far.keys()].filter((id) => laid.byId.get(id)?.is === "memory").length,
    [far, laid],
  );

  // each road as the lines it goes by, past any that is hidden
  const roadLines = useMemo(() => {
    const ties = new Map(there.links.map((one) => [one.id, one]));
    const ids = new Set(shown.map((one) => one.id));
    return roads.flatMap(({ start, ties: via, to }) => {
      let here = start;
      const passed = [start];
      for (const { from, to } of via.flatMap((id) => ties.get(id) ?? [])) {
        // (a tie may be gone along from either end; the first is of an entry in the memory begun from, or of itself)
        const isTo = here === to || there.holders.get(to)?.includes(here);
        const isFrom = here === from || there.holders.get(from)?.includes(here);
        passed.push(...(isTo && !isFrom ? [to, from] : [from, to]));
        here = isTo && !isFrom ? from : to;
      }
      const balls = [...passed, to]
        .flatMap((id) => (ids.has(id) ? (laid.byId.get(id) ?? []) : []))
        .filter((one, n, all) => one !== all[n - 1]);
      return balls.slice(1).map((ball, n): Line => ({ from: balls[n] ?? ball, to: ball, kind: "road", colour: ROAD }));
    });
  }, [there, laid, roads, shown]);

  // the names on the map: what is pointed at, picked or lit, and those tied to it; then the most tied memories
  const named = useMemo(() => {
    const began = [...lit].flatMap(([id, how]) => (how === "start" ? [id] : []));
    const most = shown
      .filter((one) => one.is === "memory" && one.form !== "diamond")
      .toSorted((a, b) => (there.sizes.get(b.id) ?? 0) - (there.sizes.get(a.id) ?? 0));
    const first = new Set([over?.id, picked, ...began, ...[...near].slice(0, 12)]);
    return [...shown.filter((one) => first.has(one.id)), ...most.slice(0, 30)].filter(
      (one, n, all) => all.indexOf(one) === n,
    );
  }, [shown, there, over, picked, lit, near]);

  return (
    <div className="relative h-full overflow-hidden">
      <Canvas camera={{ position: [0, 0, 900], far: 50_000 }} onPointerMissed={() => go({ memory: null })}>
        <Scene
          {...{ laid, shown, lines, bold, litLines, far, roadLines, near, centre, picked, lit, labels, setOver, fits }}
          cloud={cloud === "yes"}
          sizes={there.sizes}
          holders={there.holders}
          handled={handled}
          onMoved={() => setHandled((n) => n + 1)}
          bodySize={Number(bodySize)}
          lineSize={Number(lineSize)}
          spread={Number(spread)}
          onPick={(node) => go({ memory: node.is === "entry" ? (there.holders.get(node.id)?.[0] ?? null) : node.id })}
        />
      </Canvas>
      <div ref={labels} className="pointer-events-none absolute inset-0 overflow-hidden">
        {(names ? named : []).map((one) => (
          <div
            key={one.id}
            id={`label ${one.id}`}
            className={`invisible absolute max-w-64 truncate text-[12px] ${
              one.id === centre || one.id === picked ? "bg-card border-line rounded border px-1.5" : "map-name"
            }`}
          >
            {one.title}
          </div>
        ))}
      </div>
      <div className="bg-page/85 text-soft absolute top-2 right-2 flex max-w-[calc(100%-1rem)] flex-wrap items-center justify-end gap-x-3 gap-y-1 rounded-md pl-2 text-[12px]">
        <label
          className="flex items-center gap-1.5 whitespace-nowrap"
          title="Lay out only what was there at the moment looked at"
        >
          <input
            type="checkbox"
            checked={again === "yes"}
            onChange={(e) => setAgain(e.target.checked ? "yes" : "no")}
          />
          Re-arrange over time
        </label>
        <label
          className="flex items-center gap-1.5 whitespace-nowrap"
          title="Light what the thinker had in front of it at the moment looked at: red where a look began, yellow farthest from it"
        >
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
          In view
          {follow && !oneLook && (
            <span className="tabular-nums">
              {litMemories === 0
                ? "none"
                : `${litMemories} (${((100 * litMemories) / Math.max(1, memories)).toFixed(1)}%)`}
            </span>
          )}
        </label>
        <label className="flex items-center gap-1.5 whitespace-nowrap" title="Draw a cloud round what is lit">
          <input
            type="checkbox"
            checked={cloud === "yes"}
            onChange={(e) => setCloud(e.target.checked ? "yes" : "no")}
          />
          Cloud
        </label>
        <label className="flex items-center gap-1.5 whitespace-nowrap" title="Draw the memories' names on the map">
          <input type="checkbox" checked={names} onChange={(e) => setNames(e.target.checked)} />
          Labels
        </label>
        <Size name="Spread" value={spread} set={setSpread} />
        <Size name="Shapes" value={bodySize} set={setBodySize} />
        <Size name="Lines" value={lineSize} set={setLineSize} />
        {laid.byHand.size > 0 && (
          <Button
            title="Put everything moved by hand back where it was"
            onClick={() => {
              for (const [id, place] of laid.byHand) {
                Object.assign(laid.byId.get(id) ?? {}, place, { fx: null, fy: null, fz: null });
                laid.kept.set(id, place);
              }
              laid.byHand.clear();
              setHandled(handled + 1);
            }}
          >
            <Undo2 size={13} /> Put back
          </Button>
        )}
        <Button title="Show the whole map again" onClick={() => setFits(fits + 1)}>
          <Maximize size={13} /> Fit
        </Button>
      </div>
      <Legend nodes={there.nodes} links={there.links} looks={laid.byId} hidden={hidden} set={setHidden} />
    </div>
  );
}

/** How big something is drawn, from a quarter of the usual to four times it. (Pressed twice, it is the usual again.) */
const Size = ({ name, value, set }: { name: string; value: string; set: (to: string) => void }) => (
  <label className="flex items-center gap-1.5" title="Double-click for the usual size">
    {name}
    <input
      type="range"
      className="accent-accent w-20"
      min={-2}
      max={2}
      step={0.1}
      value={Math.log2(Number(value))}
      onChange={(event) => set(String(2 ** Number(event.target.value)))}
      onDoubleClick={() => set("1")}
    />
  </label>
);

const SHAPES: Readonly<Record<Form, string>> = {
  ball: "●",
  cone: "▲",
  cube: "■",
  ring: "○",
  diamond: "◆",
  dot: "•",
};
type LegendGiven = {
  nodes: Placed[];
  links: GraphLink[];
  looks: Map<string, Placed>;
  hidden: ReadonlySet<string>;
  set: (to: ReadonlySet<string>) => void;
};
/** What is on the map, each kind pressed to hide it or show it. */
function Legend({ nodes, links, looks, hidden, set }: LegendGiven) {
  const row = (key: string, name: string, n: number, mark: React.ReactNode) => (
    <li key={key}>
      <button
        type="button"
        aria-pressed={!hidden.has(key)}
        title={hidden.has(key) ? "Show these" : "Hide these"}
        className={`text-soft hover:text-ink flex items-center gap-1.5 ${hidden.has(key) ? "line-through opacity-50" : ""}`}
        onClick={() => set(hidden.has(key) ? hidden.difference(new Set([key])) : hidden.union(new Set([key])))}
      >
        <span className="grid w-4 place-items-center">{mark}</span> {name} {n}
      </button>
    </li>
  );
  const counted = <T,>(all: T[], kindOf: (one: T) => string): [string, T[]][] =>
    [...Map.groupBy(all, kindOf)].toSorted(([, a], [, b]) => b.length - a.length);
  return (
    <details
      open
      className="bg-page/85 absolute bottom-2 left-2 max-h-[80%] overflow-y-auto rounded-md px-2 py-1 text-[12px]"
    >
      <summary className="text-soft">What is on the map</summary>
      <ul>
        {counted(nodes, (one) => one.kind).map(([kind, of]) => {
          const form = looks.get(of[0]?.id ?? "")?.form ?? "dot";
          return row(kind, kind, of.length, <span style={{ color: formColour(form) }}>{SHAPES[form]}</span>);
        })}
        <li className="h-1.5" />
        {counted(links, (one) => one.kind).map(([kind, of]) => {
          const { name, colour, width } = tieLook(kind);
          const high = { thin: 1, plain: 2, heavy: 3 }[width];
          return row(
            `tie ${kind}`,
            name,
            of.length,
            <span className="w-4" style={{ background: colour, height: high }} />,
          );
        })}
      </ul>
    </details>
  );
}

// -- the scene -------------------------------------------------------------------------------------------------------

const ROAD = "#f5a524";
/** How thick each weight of line is, in the map's own measure (so one farther off is thinner), and how solid. */
const WIDTHS = { thin: [0.7, 0.4], plain: [1.1, 0.4], heavy: [2.2, 0.75] } as const;
/** How far out most of the balls stand on a map of the size those are for: on a wider one, seen from farther, lines are
 * as much thicker. */
const USUAL_REACH = 330;
/** The layout is still once it has cooled to this. */
const STILL = 0.002;
/** The most steps a frame of a map arranged for a moment: about two seconds from one to another. */
const GLIDE = 2;

type SceneGiven = {
  laid: ReturnType<typeof laidOut>;
  shown: Placed[];
  lines: Line[];
  bold: Line[];
  /** the ties between things lit */
  litLines: Line[];
  /** how many ties each thing lit is from where the looking began */
  far: ReadonlyMap<string, number>;
  cloud: boolean;
  roadLines: Line[];
  near: ReadonlySet<string>;
  centre: string | null;
  picked: string | null;
  lit: Lit;
  labels: RefObject<HTMLDivElement | null>;
  fits: number;
  /** how many ties each has */
  sizes: ReadonlyMap<string, number>;
  /** the memories each entry is in */
  holders: ReadonlyMap<string, string[]>;
  handled: number;
  onMoved: () => void;
  bodySize: number;
  spread: number;
  lineSize: number;
  setOver: (to: Placed | null) => void;
  onPick: (node: Placed) => void;
};

function Scene(given: SceneGiven) {
  const { laid, shown, lines, bold, roadLines, near, centre, picked, lit, labels, fits, sizes, setOver, onPick } =
    given;
  const { bodySize, lineSize, spread, holders, handled, onMoved, litLines, far, cloud } = given;
  const { camera, scene, gl } = useThree();
  const controls = useRef<ComponentRef<typeof TrackballControls>>(null);
  const light = useRef<DirectionalLight>(null);
  /** counted up as the balls move, for all that is drawn from where they are */
  const moved = useRef(0);
  /** how far out the balls stand: most of them, and the farthest */
  const reach = useRef({ most: 400, all: 400 });
  const fitting = useRef(true);
  useEffect(() => {
    fitting.current = fits >= 0;
  }, [fits]);

  const paper = useMemo(() => new Color(getComputedStyle(document.body).backgroundColor), []);
  useEffect(() => {
    scene.fog = new Fog(paper, 1, 2);
  }, [scene, paper]);

  useFrame(() => {
    const { simulation, nodes, kept, most } = laid;
    if (simulation.alpha() > STILL) {
      const until = performance.now() + 12;
      let ticks = 0;
      do {
        simulation.tick();
        ticks += 1;
      } while (simulation.alpha() > STILL && ticks < most && performance.now() < until);
      if (kept === placesThen) {
        restingThen = simulation.alpha();
      }
      for (const node of nodes) {
        const { x, y, z } = at(node);
        kept.set(node.id, { x, y, z });
      }
      const far = nodes.map((node) => at(node).length()).toSorted((a, b) => a - b);
      reach.current = { most: far[Math.floor(far.length * 0.95)] ?? 1, all: far.at(-1) ?? 1 };
      moved.current += 1;
    }
    // stood back to see most of it, until the map is turned by hand
    if (fitting.current && controls.current !== null) {
      controls.current.target.set(0, 0, 0);
      camera.position.setLength(Math.max(60, reach.current.most * 1.75));
    }
    // what is far off fades, and the light comes from where it is looked at
    const away = camera.position.length();
    if (scene.fog instanceof Fog) {
      scene.fog.near = away;
      scene.fog.far = away + reach.current.all * 4;
    }
    light.current?.position.copy(camera.position);
  });

  // the names: each at its ball, unless one before it is there already
  useFrame(({ size }) => {
    const taken: { x: number; y: number; wide: number }[] = [];
    for (const label of labels.current?.children ?? []) {
      const node = laid.byId.get(label.id.slice("label ".length));
      if (node !== undefined && label instanceof HTMLElement) {
        const place = at(node).project(camera);
        const [x, y] = [((place.x + 1) * size.width) / 2 + 9, ((1 - place.y) * size.height) / 2 - 9];
        const wide = label.offsetWidth;
        const free = !taken.some((one) => Math.abs(one.y - y) < 17 && x < one.x + one.wide + 4 && one.x < x + wide + 4);
        label.style.transform = `translate(${x}px, ${y}px)`;
        label.style.visibility = place.z < 1 && free ? "visible" : "hidden";
        if (place.z < 1 && free) {
          taken.push({ x, y, wide });
        }
      }
    }
  });

  useEffect(() => {
    moved.current += handled >= 0 ? 1 : 0;
  }, [handled]);
  // everything moved out from the middle, or in to it; what is looked at stays in front
  const opened = useRef(false);
  useEffect(() => {
    const by = spread / spreadNow;
    if (by !== 1) {
      spreadNow = spread;
      const maps = new Set([places, placesThen, moves, laid.byHand]);
      for (const place of new Set([...maps].flatMap((map) => [...map.values()]))) {
        Object.assign(place, { x: place.x * by, y: place.y * by, z: place.z * by });
      }
      for (const node of laid.nodes) {
        const { x, y, z } = at(node).multiplyScalar(by);
        Object.assign(node, { x, y, z }, node.fx == null ? {} : { fx: x, fy: y, fz: z });
      }
      reach.current = { most: reach.current.most * by, all: reach.current.all * by };
      if (opened.current && controls.current !== null) {
        fitting.current = false;
        const { target } = controls.current;
        camera.position.add(target.clone().multiplyScalar(by - 1));
        target.multiplyScalar(by);
      }
      moved.current += 1;
    }
    opened.current = true;
  }, [spread, laid, camera]);
  /** One taken hold of: it goes where the pointer does, as far off as it was, and a memory's own entries go with it. */
  const grab = (node: Placed, event: ThreeEvent<PointerEvent>): void => {
    if (event.button !== 0 || controls.current === null) {
      return;
    }
    const turning = controls.current;
    turning.enabled = false;
    const canvas = gl.domElement;
    const facing = new Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new Vector3()), event.point);
    const own = node.is === "memory" ? laid.nodes.filter((one) => holders.get(one.id)?.[0] === node.id) : [];
    const all = [node, ...own].map((one) => ({ one, stood: at(one) }));
    const [x, y] = [event.clientX, event.clientY];
    let begun = false;
    const ray = new Raycaster();
    const move = (to: PointerEvent): void => {
      // (a press that hardly moves is a click)
      if (!begun && Math.hypot(to.clientX - x, to.clientY - y) < 4) {
        return;
      }
      if (!begun) {
        begun = true;
        fitting.current = false;
        canvas.style.cursor = "grabbing";
        for (const { one, stood } of all) {
          if (!laid.byHand.has(one.id)) {
            laid.byHand.set(one.id, { x: stood.x, y: stood.y, z: stood.z });
          }
        }
      }
      const box = canvas.getBoundingClientRect();
      const [across, up] = [(to.clientX - box.left) / box.width, (to.clientY - box.top) / box.height];
      ray.setFromCamera(new Vector2(across * 2 - 1, 1 - up * 2), camera);
      const there = ray.ray.intersectPlane(facing, new Vector3());
      if (there === null) {
        return;
      }
      const by = there.sub(event.point);
      for (const { one, stood } of all) {
        const { x, y, z } = stood.clone().add(by);
        Object.assign(one, { x, y, z, fx: x, fy: y, fz: z });
        laid.kept.set(one.id, { x, y, z });
      }
      moved.current += 1;
    };
    const drop = (): void => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("pointercancel", drop);
      turning.enabled = true;
      canvas.style.cursor = "";
      if (begun) {
        onMoved();
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", drop);
  };

  // one picked is turned to, once the map is still
  const turnTo = useRef<string | null>(null);
  useEffect(() => {
    turnTo.current = picked;
  }, [picked]);
  useFrame(() => {
    const wanted = laid.byId.get(turnTo.current ?? "");
    if (wanted !== undefined && controls.current !== null && laid.simulation.alpha() <= STILL) {
      turnTo.current = null;
      fitting.current = false;
      const away = camera.position
        .clone()
        .sub(controls.current.target)
        .setLength(reach.current.most * 0.8);
      controls.current.target.copy(at(wanted));
      camera.position.copy(at(wanted)).add(away);
    }
  });

  // with a look lit, or one ball pointed at or picked, the rest fades
  const stands = (id: string): boolean =>
    lit.size > 0 ? lit.has(id) || id === centre : centre === null || id === centre || near.has(id);
  const faded = (colour: string): Color => new Color(colour).lerp(paper, 0.78);
  const colourOf = ({ id, colour }: Placed): Color => {
    const from = far.get(id);
    return from !== undefined ? new Color(farColour(from)) : stands(id) ? new Color(colour) : faded(colour);
  };
  const radiusOf = ({ id, form }: Placed): number =>
    bodySize *
    (form === "dot" ? 3.2 : form === "diamond" ? 4 : 5 + Math.min(9, Math.sqrt(sizes.get(id) ?? 0) * 0.9)) *
    (lit.has(id) || id === picked ? 1.5 : 1);
  const thick = (width: number) => (): number =>
    width * lineSize * Math.max(1, reach.current.most / spreadNow / USUAL_REACH);
  const quiet = lit.size > 0 || centre !== null;
  const byForm = useMemo(() => Map.groupBy(shown, (one) => one.form), [shown]);
  const byWidth = useMemo(() => Map.groupBy(lines, (one) => tieLook(one.kind).width), [lines]);
  const round = useMemo(() => {
    const at = new Map([...far.keys()].map((id, n) => [id, n]));
    return litLines.flatMap(({ from, to }): [number, number][] => {
      const [a, b] = [at.get(from.id), at.get(to.id)];
      return a === undefined || b === undefined ? [] : [[a, b]];
    });
  }, [far, litLines]);
  const spots = (): Spot[] =>
    [...far].map(([id, from]) => {
      const { x = 0, y = 0, z = 0 } = laid.byId.get(id) ?? {};
      return { x, y, z, far: from };
    });
  const arrows = useMemo(() => bold.filter((one) => !BOTH_WAYS.has(one.kind)), [bold]);
  return (
    <>
      <TrackballControls
        ref={controls}
        rotateSpeed={2.5}
        zoomSpeed={0.7}
        dynamicDampingFactor={0.2}
        onStart={() => {
          fitting.current = false;
        }}
      />
      <ambientLight intensity={1.5} />
      <directionalLight ref={light} intensity={2} />
      {FORMS.map((form) => (
        <Bodies
          key={form}
          form={form}
          nodes={byForm.get(form) ?? []}
          {...{ moved, colourOf, radiusOf, setOver, onPick, grab }}
        />
      ))}
      {(["thin", "plain", "heavy"] as const).map((weight) => (
        <Lines
          key={weight}
          lines={byWidth.get(weight) ?? NONE}
          width={thick(WIDTHS[weight][0])}
          opacity={quiet ? 0.08 : WIDTHS[weight][1]}
          moved={moved}
        />
      ))}
      {cloud && <Cloud spots={spots} ties={round} moved={moved} reach={reach} />}
      <Lines lines={litLines} width={thick(2)} opacity={0.9} moved={moved} over />
      <Lines lines={bold} width={thick(2.6)} opacity={0.95} moved={moved} />
      <Arrows lines={arrows} radiusOf={radiusOf} moved={moved} />
      <Lines lines={roadLines} width={thick(3)} opacity={0.95} moved={moved} />
    </>
  );
}

type Moved = RefObject<number>;

type BodiesGiven = {
  form: Form;
  nodes: Placed[];
  moved: Moved;
  colourOf: (node: Placed) => Color;
  radiusOf: (node: Placed) => number;
  setOver: (to: Placed | null) => void;
  onPick: (node: Placed) => void;
  grab: (node: Placed, event: ThreeEvent<PointerEvent>) => void;
};
/** Every ball of one shape, as one object, so that thousands turn smoothly. */
function Bodies({ form, nodes, moved, colourOf, radiusOf, setOver, onPick, grab }: BodiesGiven) {
  const mesh = useRef<InstancedMesh>(null);
  const placed = useRef<unknown>(null);
  // (drawn at each change of what is lit, as well as when they move)
  useEffect(() => {
    for (const [n, node] of nodes.entries()) {
      mesh.current?.setColorAt(n, colourOf(node));
    }
    if (mesh.current?.instanceColor != null) {
      mesh.current.instanceColor.needsUpdate = true;
    }
    placed.current = null;
  });
  useFrame(() => {
    if (mesh.current === null || placed.current === moved.current) {
      return;
    }
    placed.current = moved.current;
    const matrix = new Matrix4();
    for (const [n, node] of nodes.entries()) {
      const r = radiusOf(node);
      mesh.current.setMatrixAt(n, matrix.makeScale(r, r, r).setPosition(at(node)));
    }
    mesh.current.instanceMatrix.needsUpdate = true;
    mesh.current.computeBoundingSphere();
  });
  const under = (event: ThreeEvent<PointerEvent | MouseEvent>): Placed | undefined => nodes[event.instanceId ?? -1];
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a shape in the scene, not an element; every memory is in the list too
    <instancedMesh
      key={nodes.length}
      ref={mesh}
      args={[undefined, undefined, nodes.length]}
      onPointerDown={(event) => {
        event.stopPropagation();
        const node = under(event);
        if (node !== undefined) {
          grab(node, event);
        }
      }}
      onPointerMove={(event) => {
        event.stopPropagation();
        // (with a button down something is being moved, or the map turned: what is pointed at stays)
        if (event.buttons !== 0) {
          return;
        }
        setOver(under(event) ?? null);
      }}
      onPointerOut={() => setOver(null)}
      onClick={(event) => {
        event.stopPropagation();
        const node = under(event);
        if (node !== undefined && event.delta < 4) {
          onPick(node);
        }
      }}
    >
      {form === "ball" && <sphereGeometry args={[1, 18, 12]} />}
      {form === "cone" && <coneGeometry args={[1, 1.9, 14]} />}
      {form === "cube" && <boxGeometry args={[1.65, 1.65, 1.65]} />}
      {form === "ring" && <torusGeometry args={[0.85, 0.32, 10, 22]} />}
      {form === "diamond" && <octahedronGeometry args={[1.1]} />}
      {form === "dot" && <sphereGeometry args={[1, 10, 7]} />}
      <meshStandardMaterial roughness={0.65} />
    </instancedMesh>
  );
}

/** `over`: drawn after the cloud, and so not under it. */
type LinesGiven = { lines: Line[]; width: () => number; opacity: number; moved: Moved; over?: boolean };
/** Every line of one width, as one object, its places written over as they move. */
function Lines({ lines, width, opacity, moved, over = false }: LinesGiven) {
  const drawn = useMemo(() => {
    const colours = new Map<string, Color>();
    const rgb = (colour: string): number[] => {
      const made = colours.get(colour) ?? new Color(colour);
      colours.set(colour, made);
      return [made.r, made.g, made.b];
    };
    const own = lines.flatMap(({ colour, till = colour }) => [...rgb(colour), ...rgb(till)]);
    const places = new Float32Array(6 * lines.length);
    const geometry = new LineSegmentsGeometry().setPositions(places).setColors(own);
    const material = new LineMaterial({
      worldUnits: true,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      fog: true,
    });
    return { object: new LineSegments2(geometry, material), places };
  }, [lines]);
  useEffect(
    () => () => {
      drawn.object.geometry.dispose();
      drawn.object.material.dispose();
    },
    [drawn],
  );
  const placed = useRef<unknown>(null);
  useFrame(() => {
    Object.assign(drawn.object.material, { linewidth: width(), opacity });
    const key = `${drawn.object.uuid} ${moved.current}`;
    if (placed.current === key) {
      return;
    }
    placed.current = key;
    for (const [n, { from, to }] of lines.entries()) {
      drawn.places.set([from.x ?? 0, from.y ?? 0, from.z ?? 0, to.x ?? 0, to.y ?? 0, to.z ?? 0], 6 * n);
    }
    // (both ends are read from the one list, which is told that it has changed)
    const start = drawn.object.geometry.getAttribute("instanceStart");
    if ("data" in start) {
      start.data.needsUpdate = true;
    }
  });
  return lines.length === 0 ? null : (
    <primitive object={drawn.object} frustumCulled={false} renderOrder={over ? 6 : 0} />
  );
}

type ArrowsGiven = { lines: Line[]; radiusOf: (node: Placed) => number; moved: Moved };
/** Which way each of these runs: a point where it meets what it runs to. */
function Arrows({ lines, radiusOf, moved }: ArrowsGiven) {
  const mesh = useRef<InstancedMesh>(null);
  const placed = useRef<unknown>(null);
  useEffect(() => {
    for (const [n, { colour }] of lines.entries()) {
      mesh.current?.setColorAt(n, new Color(colour));
    }
    placed.current = null;
  });
  useFrame(() => {
    if (mesh.current === null || placed.current === moved.current) {
      return;
    }
    placed.current = moved.current;
    const up = new Vector3(0, 1, 0);
    for (const [n, { from, to }] of lines.entries()) {
      const way = at(to).sub(at(from)).normalize();
      const place = at(to).sub(way.clone().multiplyScalar(radiusOf(to) + 4));
      const turned = new Quaternion().setFromUnitVectors(up, way);
      mesh.current.setMatrixAt(n, new Matrix4().compose(place, turned, new Vector3(2.6, 7, 2.6)));
    }
    mesh.current.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh key={lines.length} ref={mesh} args={[undefined, undefined, lines.length]} frustumCulled={false}>
      <coneGeometry args={[1, 1, 10]} />
      <meshBasicMaterial />
    </instancedMesh>
  );
}
