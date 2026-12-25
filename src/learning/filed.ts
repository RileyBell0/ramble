/**
 * What the filing step makes of a region's jottings (`file.ts`): the entries to be, each known to the steps after by a
 * handle of its own (R1, R2 ...), and the offshoots begun for them; and how both are shown to Link and Reinforce.
 *
 * Everything a step names is still a handle here. What a handle stands for in the store is said by `resolve.ts` alone.
 */

import { xmlAttr, xmlText } from "../lib/xml.ts";

/** What an entry may rest on that is no handle. */
export const GENERAL = "general knowledge";

/** A jotting as the filing step filed it. The names it gives are as the model wrote them. */
export type FiledEntry = Readonly<{
  handle: string;
  /** the jotting, as the jotting call wrote it */
  words: string;
  /** a word for what kind it is; null: none fit */
  kind: string | null;
  /** the things it concerns */
  about: readonly Readonly<{ name: string; kind: string }>[];
  /** the memories it goes in, by handle */
  residesIn: readonly string[];
  /** what it came from: a handle, or general knowledge, each with the words there it rests on */
  restsOn: readonly Readonly<{ on: string; words: readonly string[] }>[];
  /** where in the region's working it was learned, as a byte of it; null: not found */
  at: number | null;
}>;

/** A new memory the filing step began, for the entries that name its handle. */
export type FiledOffshoot = Readonly<{
  handle: string;
  /** the memories it comes from, by handle */
  from: readonly string[];
  name: string;
  kind: string;
  attributes: Readonly<Record<string, string>>;
}>;

/** What the filing step gave back. `left`: the lines of the jotting answer it filed nowhere. */
export type Filed = Readonly<{
  entries: readonly FiledEntry[];
  offshoots: readonly FiledOffshoot[];
  left: readonly string[];
}>;

/** A handle as a model wrote it, as it is shown: spaces, brackets and case aside ("[m3]" is M3). */
export const handleOf = (written: string): string =>
  written
    .trim()
    .replace(/^\[(.*)\]$/, "$1")
    .trim()
    .toUpperCase();

/** Whether what an entry rests on is general knowledge. */
export const isGeneral = (on: string): boolean => handleOf(on) === GENERAL.toUpperCase();

/** What was filed, as Link and Reinforce are shown it beside the view. An offshoot is named by its name: nothing they
 * are shown has its handle. */
export function drawFiled({ entries, offshoots }: Filed): string {
  const nameOf = new Map(offshoots.map((one) => [one.handle, one.name]));
  const named = (handle: string): string => nameOf.get(handleOf(handle)) ?? handle;
  const drawn = entries.map((entry) =>
    block("learning", { handle: entry.handle, kind: entry.kind }, [
      textEl("text", {}, entry.words),
      ...entry.restsOn.map(({ on, words }) =>
        words.length === 0
          ? textEl("rests_on", { on: named(on) }, null)
          : `<rests_on${attrsOf({ on: named(on) })}>${words.map((one) => textEl("words", {}, one)).join("")}</rests_on>`,
      ),
      ...entry.about.map(({ name, kind }) => textEl("about", { kind: kind === "" ? null : kind }, name)),
      ...entry.residesIn.map((handle) => textEl("resides", {}, named(handle))),
    ]),
  );
  return ["<learnings>", drawn.join("\n\n"), "</learnings>"].join("\n");
}

type Attrs = Readonly<Record<string, string | null>>;

const attrsOf = (attrs: Attrs): string =>
  Object.entries(attrs)
    .flatMap(([name, value]) => (value === null ? [] : [` ${name}="${xmlAttr(value)}"`]))
    .join("");

/** An element holding text, escaped; `null`, an element with nothing inside. */
const textEl = (tag: string, attrs: Attrs, inner: string | null): string =>
  inner === null ? `<${tag}${attrsOf(attrs)}/>` : `<${tag}${attrsOf(attrs)}>${xmlText(inner)}</${tag}>`;

/** An element holding others, each on its own line. */
const block = (tag: string, attrs: Attrs, children: readonly string[]): string =>
  [`<${tag}${attrsOf(attrs)}>`, ...children, `</${tag}>`].join("\n");
