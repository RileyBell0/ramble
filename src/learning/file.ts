/**
 * The filing step: the jotting call's answer, given whole as it came beside the region, filed by one model. It answers
 * with one call of one tool, `file`, holding the whole filing: the offshoots it begins, each with the jottings that
 * reside in it, then every other jotting. What did not land (a name that is no handle shown, a jotting left out) is
 * said back once, and the call asked once more for that alone.
 *
 * It places a jotting and never rewrites one: putting right what the thinker got wrong is not its to do. A jotting's
 * words are its copy; which lines of the answer they are is found (`placing.ts`), so a jotting given twice is one entry,
 * and what was left out can be named. Where in the region it was learned is found from the words it quoted.
 *
 * Which memories it may name is kept here and not in its tool, so the tool is the same on every call: a call naming one
 * that is not there is told so, and never shown a list of what there is.
 */

import { z } from "zod";
import { wording } from "../lib/wording.ts";
import { xmlText, xmlUnescape } from "../lib/xml.ts";
import { type Asking, look } from "../shared/look.ts";
import { PLAIN_WORD, RESERVED_NAMES } from "../shared/source-is.ts";
import { type Filed, type FiledEntry, type FiledOffshoot, handleOf, isGeneral } from "./filed.ts";
import { type Found, findLines, Searchable } from "./placing.ts";
import { INSTRUCTIONS, type RegionView, said } from "./shown.ts";
import { specsIn } from "./specs.ts";

/** How many times the model answers: the second is the last, whatever it leaves. */
const ANSWERS = 2;

/** The names an offshoot's memory carries already, which an attribute given to it cannot be: every memory's own, and
 * its name and kind, the tool's own fields. */
const TAKEN_NAMES: readonly string[] = [...RESERVED_NAMES, "name", "kind"];

// The call, as its tool has it (`prompts/record-filing-flash-tools.md`); checked against that before it gets here.
const JottingSchema = z.object({
  about: z.array(z.object({ name: z.string(), kind: z.string() })),
  resides: z.array(z.string()),
  jotting: z.string(),
  began: z.string(),
  learned: z.string(),
  rests_on: z.array(z.object({ on: z.string(), words: z.array(z.string()) })),
  kind: z.string(),
});
const OffshootSchema = z.object({
  from: z.array(z.string()),
  name: z.string(),
  kind: z.string(),
  attributes: z.array(z.object({ name: z.string(), value: z.string() })),
  jottings: z.array(JottingSchema),
});
const FilingSchema = z.object({ offshoots: z.array(OffshootSchema), jottings: z.array(JottingSchema) });
type Jotting = z.infer<typeof JottingSchema>;
type Offshoot = z.infer<typeof OffshootSchema>;

export async function file(
  model: Asking,
  view: RegionView,
  jotted: string,
  working: string,
  stop: AbortSignal,
): Promise<Filed> {
  const lines = jotted
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (lines.length === 0) {
    return { entries: [], offshoots: [], left: [] };
  }
  // (asked once more where it kept nothing)
  const first = await fileOnce(model, view, jotted, lines, working, stop);
  return first.entries.length > 0 ? first : fileOnce(model, view, jotted, lines, working, stop);
}

async function fileOnce(
  model: Asking,
  view: RegionView,
  jotted: string,
  lines: readonly string[],
  working: string,
  stop: AbortSignal,
): Promise<Filed> {
  const filing = filingOf(view, lines, working);
  let answers = 0;
  let finished = false;
  await look(
    model,
    {
      instructions: wording(INSTRUCTIONS, "record-filing-flash"),
      whenCut: { fails: "Record's filing step" },
      tools: specsIn("record-filing-flash-tools"),
      view: said("record-filing-flash-user", { stretch: view.stretch, jotted: xmlText(jotted) }),
      require: () => "file",
      take(call) {
        const faults = filing.take(FilingSchema.parse(call.args), answers > 0);
        const left = filing.left();
        answers += 1;
        finished = faults.length === 0 && left.length === 0;
        if (finished) {
          return said("record-filing-kept");
        }
        if (left.length > 0) {
          filing.namedBack();
        }
        return [
          faults.length === 0
            ? said("record-filing-kept")
            : said("record-filing-flash-except", { faults: faults.join("\n") }),
          ...(left.length === 0 ? [] : [said("record-filing-left", { lines: left.join("\n") })]),
          said("record-filing-flash-again"),
        ]
          .map((part) => part.trim())
          .join("\n\n");
      },
      faults(_call, faults) {
        answers += 1;
        return said("record-filing-call-faults", { faults });
      },
      done: () => finished || answers >= ANSWERS,
    },
    stop,
  );
  return filing.filed();
}

/** A jotting placed: as the model filed it, its words, the answer's lines they are (none found: empty), and where in
 * the region it was learned. */
type Placed = Readonly<{ given: Jotting; words: string; lines: readonly number[]; learned: Found | null }>;

/** The filing as the model's answers come. */
function filingOf(view: RegionView, lines: readonly string[], working: string) {
  const stretch = new Searchable(working);
  // by the lines each is, or its words where they are found in none
  const placed = new Map<string, Placed>();
  // those found in no line when the lines left were named back; null: none named back yet
  let unfoundBefore: Set<string> | null = null;

  // an offshoot's handle is a memory's, as any memory in view has one: the numbers after the highest shown
  const used = [
    ...view.stretch.matchAll(/\bM(\d+)\b/g),
    ...[...view.handles.keys()].map((one) => /^M(\d+)$/.exec(one)),
  ];
  const highest = Math.max(0, ...used.map((match) => Number(match?.[1] ?? 0)));
  const begun = new Map<string, FiledOffshoot>();

  const isShown = (handle: string): boolean => view.handles.has(handle) || begun.has(handle);
  // (a memory, or a source, a call or a message, each of which has a memory: anything shown but an entry)
  const isMemory = (written: string): boolean => /^[MSTC]\d+$/.test(handleOf(written)) && isShown(handleOf(written));
  const notShown = (written: string): string =>
    said("record-filing-not-an-id", { named: JSON.stringify(written.trim()) });

  /** -> the offshoot's handle, or what is wrong with it */
  const begin = (offshoot: Offshoot): { handle: string } | { fault: string } => {
    const name = xmlUnescape(offshoot.name).trim();
    const kind = xmlUnescape(offshoot.kind).trim();
    const from = offshoot.from.map(handleOf);
    const same = [...begun.values()].find(
      (one) => one.name === name && new Set(one.from).symmetricDifference(new Set(from)).size === 0,
    );
    if (same !== undefined) {
      return { fault: said("record-filing-created-already", { handle: same.handle, from: same.from.join(", ") }) };
    }
    const stranger = offshoot.from.find((one) => !isMemory(one));
    if (stranger !== undefined) {
      return { fault: notShown(stranger) };
    }
    const attributes = offshoot.attributes.map((one) => [one.name.trim(), xmlUnescape(one.value)] as const);
    const faults = [
      ...(name === "" ? ["name: empty"] : []),
      ...(kind === "" ? ["kind: empty"] : []),
      ...attributes.flatMap(([attribute]) => attributeFault(attribute) ?? []),
    ];
    if (faults.length > 0) {
      return { fault: said("record-filing-call-faults", { faults: faults.join("; ") }) };
    }
    const handle = `M${highest + begun.size + 1}`;
    begun.set(handle, { handle, from, name, kind, attributes: Object.fromEntries(attributes) });
    return { handle };
  };

  /** -> null, or what is wrong with it, nothing of it kept */
  const place = (given: Jotting): string | null => {
    const stranger =
      given.resides.find((one) => !isMemory(one)) ??
      given.rests_on.map((one) => one.on).find((on) => !isGeneral(on) && !isShown(handleOf(on)));
    if (stranger !== undefined) {
      return notShown(stranger);
    }
    const words = xmlUnescape(given.jotting);
    const found = findLines(lines, words);
    // (placed again: the later placement stands)
    for (const [key, one] of placed) {
      if (one.words === words || one.lines.some((i) => found.includes(i))) {
        placed.delete(key);
      }
    }
    // (and where a line named back as left is now found, the placement made of it before, in words found in no line,
    // is the one whose closest line it is: else the same jotting would be kept twice)
    for (const key of found.length > 0 ? (unfoundBefore ?? []) : []) {
      const closest = findLines(lines, placed.get(key)?.words ?? "", 0);
      if (placed.has(key) && closest.some((i) => found.includes(i))) {
        placed.delete(key);
      }
    }
    // (words quoted that are not found: the closest is taken, and never asked for again)
    const began = stretch.find(xmlUnescape(given.began));
    const learned = stretch.guess(xmlUnescape(given.learned), began?.start ?? 0);
    placed.set(found.length === 0 ? `words: ${words}` : found.join(","), { given, words, lines: found, learned });
    return null;
  };

  const isPlaced = (words: string): boolean => {
    const found = findLines(lines, words);
    return [...placed.values()].some((one) => one.words === words || one.lines.some((i) => found.includes(i)));
  };

  return {
    /** An answer taken: every offshoot and jotting of it that can be. `again`: it is the second, in which a jotting
     * the first placed is not placed again. -> what is wrong with the rest */
    take({ offshoots, jottings }: z.infer<typeof FilingSchema>, again: boolean): string[] {
      const faults: string[] = [];
      // (a jotting given twice in one answer resides in all it was given in)
      const taken = new Map<string, Jotting>();
      const takeJotting = (one: Jotting, offshoot: readonly string[]): void => {
        const words = xmlUnescape(one.jotting);
        const before = taken.get(words);
        if (again && before === undefined && isPlaced(words)) {
          return;
        }
        const resides = [...(before?.resides ?? []), ...offshoot, ...one.resides].map((handle) => handle.trim());
        const given = { ...(before ?? one), resides: [...new Set(resides)] };
        const fault = place(given);
        if (fault === null) {
          taken.set(words, given);
        } else {
          faults.push(`${JSON.stringify(words)}: ${fault}`);
        }
      };
      for (const offshoot of offshoots) {
        const made = begin(offshoot);
        if ("fault" in made) {
          faults.push(`offshoot ${JSON.stringify(xmlUnescape(offshoot.name).trim())}: ${made.fault}`);
          continue;
        }
        for (const one of offshoot.jottings) {
          takeJotting(one, [made.handle]);
        }
      }
      for (const one of jottings) {
        takeJotting(one, []);
      }
      return faults;
    },

    /** the answer's lines in no jotting placed */
    left: (): string[] => lines.filter((_, i) => ![...placed.values()].some((one) => one.lines.includes(i))),

    /** the lines left have been named back to the model: what it places from now on is its answer to that */
    namedBack(): void {
      unfoundBefore ??= new Set([...placed].flatMap(([key, one]) => (one.lines.length === 0 ? [key] : [])));
    },

    /** the filing as it stands: its entries in the order the jottings were written, those found in no line last */
    filed(): Filed {
      const inOrder = [...placed.values()].toSorted(
        (a, b) => (a.lines[0] ?? lines.length) - (b.lines[0] ?? lines.length),
      );
      return {
        entries: inOrder.map(
          ({ given, words, learned }, i): FiledEntry => ({
            handle: `R${i + 1}`,
            words,
            kind: given.kind.trim() === "" ? null : given.kind.trim(),
            about: given.about,
            residesIn: given.resides,
            restsOn: given.rests_on.map((one) => ({ on: one.on, words: one.words.map(xmlUnescape) })),
            at: learned === null ? null : Buffer.byteLength(working.slice(0, learned.end), "utf8"),
          }),
        ),
        offshoots: [...begun.values()],
        left: this.left(),
      };
    },
  };
}

/** What is wrong with the name of an attribute an offshoot is given; null: nothing. */
function attributeFault(name: string): string | null {
  return TAKEN_NAMES.includes(name)
    ? `attributes: ${JSON.stringify(name)} is one every memory carries for its own use`
    : PLAIN_WORD.test(name)
      ? null
      : `attributes: ${JSON.stringify(name)} is not a plain word`;
}
