/** How each kind of thing on the map looks: a memory's shape and colour by what it is, a tie's colour by what it says. */

import type { GraphNode, History } from "../types.ts";

/** A learned region's memory, a message's, another source's (a file, a search, a result), one that is of no source (a
 * topic), a grouping, an entry. */
export type Form = "ball" | "cone" | "cube" | "ring" | "diamond" | "dot";
export const FORMS: readonly Form[] = ["ball", "cone", "cube", "ring", "diamond", "dot"];

const dark = matchMedia("(prefers-color-scheme: dark)");
/** A colour on a light page, and on a dark one. */
type Pair = readonly [string, string];
const shown = ([light, onDark]: Pair): string => (dark.matches ? onDark : light);

const MESSAGE: Pair = ["#b8408f", "#e683c6"];
const SOURCE: Pair = ["#19798b", "#4cc3d6"];
const FORM_COLOURS: Readonly<Record<Form, Pair>> = {
  ball: ["#3a4659", "#c3cddd"],
  cone: MESSAGE,
  cube: SOURCE,
  ring: ["#7a52c7", "#a98bf0"],
  diamond: ["#8f9a1c", "#c6d04a"],
  dot: ["#a3a9b5", "#737c90"],
};
export const formColour = (form: Form): string => shown(FORM_COLOURS[form]);

/** What each ball is, and its colour: an entry's says whose word it is, a message's or another source's. */
export function looksOf(graph: Pick<History, "nodes" | "links">): Map<string, { form: Form; colour: string }> {
  const formOf = ({ is, kind, source }: GraphNode): Form =>
    is === "entry"
      ? "dot"
      : kind === "grouping"
        ? "diamond"
        : kind === "experience"
          ? "ball"
          : kind === "message"
            ? "cone"
            : source
              ? "cube"
              : "ring";
  const looks = new Map(
    graph.nodes.map((one): [string, { form: Form; colour: string }] => {
      const form = formOf(one);
      return [one.id, { form, colour: formColour(form) }];
    }),
  );
  for (const { from, to, kind } of graph.links) {
    const [entry, source] = [looks.get(from), looks.get(to)];
    if (kind === "cites" && entry?.form === "dot" && (source?.form === "cone" || source?.form === "cube")) {
      entry.colour = source.colour;
    }
  }
  return looks;
}

/** What was looked for, by how many ties it is from where the looking began: 0, 1, 2, and 3 or more. */
export const FAR_COLOURS = ["#d90429", "#ff6a00", "#ffa800", "#ffd60a"] as const;
export const farColour = (far: number): string => FAR_COLOURS[Math.min(far, 3) as 0 | 1 | 2 | 3]; // cast: a count, three at most

/** A tie's name on the page, its colour, and how heavy it is drawn. Those that say the same sort of thing are near in
 * hue: a region's thread warm, what it read and wrote cool. */
type TieLook = { name: string; colour: Pair; width: "thin" | "plain" | "heavy" };
const TIES: Readonly<Record<string, TieLook>> = {
  holds: { name: "entry in memory", colour: ["#b9c2cf", "#3a465e"], width: "thin" },
  next: { name: "next region", colour: ["#b8781c", "#e0a24a"], width: "heavy" },
  opened: { name: "opened", colour: SOURCE, width: "plain" },
  "added to": { name: "added to", colour: ["#7186ad", "#7186ad"], width: "plain" },
  helped: { name: "found helpful", colour: ["#2f8a4c", "#5cc27a"], width: "heavy" },
  "learned in": { name: "learned in", colour: ["#b9c2cf", "#3a465e"], width: "thin" },
  cites: { name: "came from", colour: ["#5f6878", "#a3abba"], width: "thin" },
  changed_by: { name: "changed by", colour: ["#3657c8", "#7f9cf0"], width: "plain" },
  corrected_by: { name: "corrected by", colour: ["#c43d3d", "#ef6b6b"], width: "plain" },
  settled_by: { name: "settled by", colour: ["#2a9d8f", "#2a9d8f"], width: "plain" },
  continues: { name: "continues", colour: ["#7a52c7", "#a98bf0"], width: "plain" },
  differs: { name: "differs from", colour: MESSAGE, width: "plain" },
  exception_to: { name: "exception to", colour: ["#d07a1f", "#f09a45"], width: "plain" },
  adds_to: { name: "adds to", colour: ["#a0703c", "#a0703c"], width: "plain" },
  "rests on": { name: "rests on", colour: ["#5b5fd1", "#5b5fd1"], width: "plain" },
  grouped: { name: "grouped", colour: ["#8f9a1c", "#c6d04a"], width: "plain" },
  "written from": { name: "written from", colour: ["#8c74b8", "#8c74b8"], width: "plain" },
  linked_to: { name: "linked to", colour: ["#9c8a6a", "#9c8a6a"], width: "plain" },
};
const OTHER: Omit<TieLook, "name"> = { colour: ["#b3b9c4", "#5c6578"], width: "plain" };
export function tieLook(kind: string): { name: string; colour: string; width: TieLook["width"] } {
  const { name = kind.replaceAll("_", " "), colour, width }: Partial<TieLook> & typeof OTHER = TIES[kind] ?? OTHER;
  return { name, colour: shown(colour), width };
}
/** The ties that say the same from either end, so no arrow is drawn on them. */
export const BOTH_WAYS: ReadonlySet<string> = new Set(["next", "linked_to", "grouped", "differs"]);
/** How hard a tie pulls in the layout, beside the rest: these two are the commonest, and would draw a region's many
 * entries into a knot round it. */
export const pullOf = (kind: string): number => (kind === "learned in" || kind === "cites" ? 0.25 : 1);
