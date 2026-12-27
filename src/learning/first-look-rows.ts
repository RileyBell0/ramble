/**
 * A source's first look as its memory keeps it: the look's lines that stood, each with what it rests on (the source's own
 * words quoted, other lines of the look, general knowledge), what it is about and the line it corrects; and the entries
 * and links they are written as.
 */

import { instantOf } from "../lib/dates.ts";
import { namesOf, namesTheSource } from "../shared/source-is.ts";
import type { FirstLook } from "../shared/work-steps.ts";
import { CITES, HOLDS, RESTS_ON } from "../store/links.ts";
import { isRecord, list, text } from "./fields.ts";
import { GENERAL } from "./filed.ts";
import type { Copied, Named, NewEntry, NewLink } from "./plan.ts";

/**
 * A source's first look, as the entries of its memory: its description (what it is, what it is good for) and what the
 * look noted, each dated when the work read the source, each one of those the memory began with. What the look noted
 * cites the source, with the words it quoted; one resting on another of the look's rests on it; one correcting
 * another is said by the one corrected. `looked`: the lines that quoted it, with the words each copied.
 */
export function firstLookRows(
  look: FirstLook,
  memory: string,
  newId: (key: string) => string,
): { entries: NewEntry[]; links: NewLink[]; looked: Copied[] } {
  const entries: NewEntry[] = [];
  const links: NewLink[] = [];
  const read = instantOf(look.at);
  const place = (entry: string, createdBy: string): NewLink => ({
    from: { memory },
    kind: HOLDS,
    to: { entry },
    createdBy,
    original: true,
  });

  const description = look.kept?.description ?? null;
  for (const [kind, words] of [
    ["what it is", description?.whatItIs ?? ""],
    ["good for", description?.goodFor ?? ""],
  ] as const) {
    if (words !== "") {
      const entry = newId(kind);
      entries.push({
        id: entry,
        words,
        learnedAt: read,
        attributes: { kind },
        fromGeneralKnowledge: false,
        about: [],
        createdBy: "learner",
      });
      links.push(place(entry, "learner"));
    }
  }

  const noted = readLinesOf(look).map((line) => ({ line, entry: newId(`line ${line.key}`) }));
  const entryOf = new Map(noted.map(({ line, entry }) => [line.key, entry]));
  for (const { line, entry } of noted) {
    entries.push({
      id: entry,
      words: line.text,
      learnedAt: read,
      attributes: line.kind === "" ? {} : { kind: line.kind },
      fromGeneralKnowledge: line.general,
      about: line.about,
      createdBy: "reader",
    });
    links.push(place(entry, "reader"), {
      from: { entry },
      kind: CITES,
      to: { memory },
      createdBy: "reader",
      attributes: { rows: line.spans.length === 0 ? [{}] : line.spans.map((words) => ({ quote: words.join("\n") })) },
    });
    for (const key of line.keys) {
      const on = entryOf.get(key);
      if (on !== undefined && on !== entry) {
        links.push({
          from: { entry },
          kind: RESTS_ON,
          to: { entry: on },
          createdBy: "reader",
          attributes: { how: "keyed" },
        });
      }
    }
    const corrected = line.corrects === "" ? undefined : entryOf.get(line.corrects);
    if (corrected !== undefined && corrected !== entry) {
      links.push({ from: { entry: corrected }, kind: "corrected_by", to: { entry }, createdBy: "reader" });
    }
  }
  const looked = noted
    .map(({ line, entry }) => ({ entry, words: line.spans.flat() }))
    .filter((one) => one.words.length > 0);
  return { entries, links, looked };
}

/** One of a first look's lines. */
export type ReadLine = Readonly<{
  key: string;
  kind: string;
  text: string;
  spans: readonly (readonly string[])[];
  general: boolean;
  keys: readonly string[];
  about: readonly Named[];
  corrects: string;
}>;

/** A first look's lines that stood, with text, as the memory of its source keeps them. */
export function readLinesOf(look: FirstLook): ReadLine[] {
  const lines = look.kept?.lines ?? [];
  const names = namesOf(look);
  const keys = new Set(lines.map((one) => one.key));
  return lines.flatMap((one): ReadLine[] => {
    const lineText = text(one.fields["text"]);
    if (lineText.trim() === "") {
      return [];
    }
    const spans: string[][] = [];
    const restsOn: string[] = [];
    let general = false;
    for (const entry of list(one.fields["rests_on"])) {
      const on = isRecord(entry) ? text(entry["on"]).trim() : text(entry).trim();
      if (namesTheSource(on, names)) {
        spans.push(
          isRecord(entry)
            ? list(entry["words"])
                .map((span) => text(span))
                .filter((span) => span.trim() !== "")
            : [],
        );
      } else if (keys.has(on) && on !== one.key) {
        restsOn.push(on);
      } else if (on.toLowerCase() === GENERAL) {
        general = true;
      }
    }
    const about = list(one.fields["about"])
      .flatMap((entry): Named[] =>
        isRecord(entry)
          ? [{ name: text(entry["name"]).trim(), kind: text(entry["kind"]).trim() }]
          : [{ name: text(entry).trim(), kind: "" }],
      )
      .filter(({ name }) => name !== "");
    const corrects = text(one.fields["corrects"]).trim();
    return [
      {
        key: one.key,
        kind: one.kind,
        text: lineText,
        spans,
        general,
        keys: [...new Set(restsOn)],
        about: about.filter((a, i) => about.findIndex((b) => b.kind === a.kind && b.name === a.name) === i),
        corrects: corrects !== "" && corrects !== one.key && keys.has(corrects) ? corrects : "",
      },
    ];
  });
}
