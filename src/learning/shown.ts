/**
 * What learning's steps are shown of a region: the thinker's context as it had
 * it, drawn by the one drawer (`shared/context`, `toXml`) with the region marked off in `<learning_from>`, inside the
 * wrappers each step's prompts already use. Nothing is drawn here.
 *
 *   context   Link's and Reinforce's: the whole context, what followed the region too
 *   stretch   the filing step's: cut at the end of the region
 *   jotting   the jotting call's: cut at the end of the region, then the opening of the working that came next
 *
 * With them, what each handle the drawing gives stands for (`handles`), for `resolve` to read what the steps say by.
 */

import { wording } from "../lib/wording.ts";
import { xmlOf, xmlText } from "../lib/xml.ts";
import { prepare } from "../shared/context/prepare.ts";
import { prepareStretch } from "../shared/context/prepare-stretch.ts";
import { renderStretch } from "../shared/context/render.ts";
import { toXml } from "../shared/context/to-xml.ts";
import type { Block, Config, Context, Memory, Seen, Source, Stretch } from "../shared/context/types.ts";
import { memoriesShown, reservedId } from "../shared/context/util.ts";
import { argumentsOf, holdsMessages, recallAsked } from "../shared/tools/results.ts";
import { readMemory } from "../store/read-memory.ts";
import type { Store } from "../store/store.ts";
import type { Region } from "./learned.ts";
import { eachOnce, keptAs, messageKeptAs, metKeptAs, sourceMet } from "./met.ts";

const PROMPTS = new URL("prompts", import.meta.url).pathname;
export const INSTRUCTIONS = new URL("instructions", import.meta.url).pathname;

/** A text of learning's, read fresh, its fields filled. */
export const said = (name: string, fields: Readonly<Record<string, string>> = {}): string =>
  wording(PROMPTS, name, fields);

/** What a handle stands for: a memory or an entry by its id, the entry with the memory it was shown in; a source by the
 * name the store keeps its memory under. */
export type Named =
  | Readonly<{ memory: string }>
  | Readonly<{ entry: string; shownIn: string }>
  | Readonly<{ source: string }>;

/** What a region's steps are shown, and what each handle in it stands for. */
export type RegionView = Readonly<{
  /** the jotting call's, in `<provided>`: cut at the end of `<learning_from>`, then in `<after>` the opening of the
   * working that came next */
  jotting: string;
  /** the filing step's, in `<provided>`: cut at the end of `<learning_from>`, nothing after */
  stretch: string;
  /** Link's and Reinforce's: the `<model_context>` alone, which they set the filed entries beside */
  context: string;
  /** the handle of the region's own memory */
  region: string;
  /** by handle as shown, M3; null: shown, and nothing the store keeps a memory of */
  handles: ReadonlyMap<string, Named | null>;
}>;

/** How a reader of the thinker's context as material is shown it: things named by `handle`, each region's memory
 * apart. */
const DRAWN_AS: Config = { idName: "handle", apart: true, everyLearnedAt: false, callHandles: true };

/** How many words of the working that came next the jotting call is shown, at the least. */
const AFTER_WORDS = 120;

/**
 * `context`: the thinker's context as it stood when the region fell due. `from`, `to`: the region's blocks, by their
 * place among the context's; `started`, `ended`: when the thinker was at work on it. `id`: the id the region's memory
 * will have.
 */
export function shownTo(
  context: Context,
  region: Readonly<{
    id: string;
    from: number;
    to: number;
    after?: number;
    started: Temporal.Instant;
    ended: Temporal.Instant | null;
  }>,
  /** a message's own id, by the number the thinker knows it by (null: not known) */
  messageId: (number: number) => string | null = () => null,
  /** what has been learned already of the work still in front of the thinker: the memories of the regions before this
   * one whose thinking has not been cut yet. Learning's own addition, in a block of its own (`<last_run_learnings>`):
   * nothing the thinker was sent is changed for it */
  learnedHere: Stretch = [],
): Pick<Region, "view" | "working" | "recent" | "sources"> {
  // what followed the region: the thinker's work up to the end of the piece after it (`after`), and no memory brought
  // in since: the memory shown is what the thinker had when it made the region's last reply
  const followed = context.blocks
    .slice(region.to, region.after ?? context.blocks.length)
    .filter((block) => block.kind !== "view");
  const shownWhole = { ...context, blocks: [...context.blocks.slice(0, region.to), ...followed] };
  // the region's own memory is given its number now, so the drawing can name it and `resolve` can read it back
  const own = `M${reservedId(context.ids.memories, region.id)}`;
  const learningFrom = {
    start: region.from,
    end: region.to,
    memory: reservedId(context.ids.memories, region.id),
    began: region.started,
    ended: region.ended,
  };
  const modelContext = (shown: Context, after = ""): string => {
    // (a memory view with nothing to draw, a small look that brought nothing, was no message to the thinker: its
    // empty block is taken out)
    const drawn = toXml(shown, prepare(shown), DRAWN_AS, learningFrom).replace(
      /<memories drawn_at="[^"]*">\n<\/memories>\n/g,
      "",
    );
    // (drawn after the thinker's own, so the numbers it was given stand)
    const seen: Seen = { memories: new Map(), entries: new Map(), ids: shown.ids };
    const learned =
      learnedHere.length === 0 ? null : renderStretch(prepareStretch(learnedHere, seen), "stretch", DRAWN_AS);
    const withLearned =
      learned === null
        ? drawn
        : drawn.replace(
            /\n\n<work>\n/,
            `\n\n<last_run_learnings>\n${xmlOf(learned)}\n</last_run_learnings>\n\n<work>\n`,
          );
    const turns = after === "" ? withLearned : withLearned.replace(/\n<\/work>$/, `\n${after}\n</work>`);
    return `<model_context>\n${turns}\n</model_context>`;
  };
  const whole = modelContext(shownWhole);
  const cut = { ...context, blocks: context.blocks.slice(0, region.to) };
  const opening = afterOpening(followed);

  const ownBlocks = context.blocks.slice(region.from, region.to);
  const view: RegionView = {
    stretch: said("record-turn", { context: modelContext(cut) }),
    jotting: said("record-turn", {
      context: modelContext(cut, opening === null ? "" : said("record-jotting-after", opening)),
    }),
    context: whole,
    region: own,
    handles: handlesOf(shownWhole, messageId, learnedHere),
  };
  return {
    view,
    working: ownBlocks
      .flatMap((block) => (block.kind === "reasoning" || block.kind === "text" ? [block.text] : []))
      .join("\n\n"),
    recent: new Set(context.recent.map((memory) => memory.databaseId)),
    sources: eachOnce(
      ownBlocks.flatMap((block) => {
        // (a message the thinker opened is a source too, by its own id)
        if (block.kind === "notifications") {
          return block.of.flatMap((one) => {
            const id = one.opened ? messageId(one.id) : null;
            return id === null ? [] : [sourceMet({ kind: "message", id })];
          });
        }
        // (and so are a recall, by what it asked, and a message the thinker sent, though it holds neither)
        if (block.kind === "result" && (block.is === null || block.attrs["sent"] !== undefined)) {
          const call = ownBlocks.find((one) => one.kind === "call" && one.id === block.callId);
          const asked = call?.kind === "call" ? recallAsked(call) : null;
          const sent = /^C(\d+)$/.exec(block.attrs["sent"] ?? "");
          const id = sent === null ? null : messageId(Number(sent[1]));
          return asked !== null ? [sourceMet(asked)] : id === null ? [] : [sourceMet({ kind: "message", id })];
        }
        const source = sourceOf(block);
        return source === null ? [] : [sourceMet(source)];
      }),
    ),
  };
}

/**
 * What has been learned already of the work still in front of the thinker: the memories of the regions before this
 * one whose thinking has not been cut yet, whole, oldest first, so a region's steps see what is already learned of
 * what they are looking at. `held`: the number of the first region still in its context then; `region`: this one's.
 */
export function learnedInView(store: Store, held: number, region: number): Stretch {
  return store
    .query<{ id: string }, [number, number]>(
      "SELECT id FROM memories WHERE region_number >= ? AND region_number < ? ORDER BY region_number",
    )
    .all(held, region)
    .flatMap(({ id }) => {
      const read = readMemory(store, id);
      return read === null || read.region === null ? [] : [{ ...read.memory, level: "whole" as const, ...read.region }];
    });
}

/** A result that is a source, as learning keeps one: a file by its path, a tool's output by its call. */
function sourceOf(block: Block) {
  if (block.kind !== "result" || block.is === null || block.is === "message" || holdsMessages(block)) {
    return null;
  }
  return block.is === "file"
    ? ({ kind: "file", path: block.attrs["path"] ?? "" } as const)
    : ({ kind: "result", tool: block.attrs["tool"] ?? "", arguments: argumentsOf(block) } as const);
}

/**
 * What each handle the drawing gives stands for: a memory (`M3`) and an entry (`E7`) in view, a call of the thinker's
 * (`T2`, numbered in the order the drawing writes them) as the source it brought, a source it holds (`S5`), a message it
 * had word of (`C4`).
 */
function handlesOf(context: Context, messageId: (number: number) => string | null, learnedHere: Stretch) {
  const handles = new Map<string, Named | null>();
  // every memory with a number, one only named by a tie too
  for (const [id, number] of context.ids.memories) {
    handles.set(`M${number}`, { memory: id });
  }
  // every entry drawn, in the memory that first drew it
  const drawn = new Map<string, Memory>();
  for (const memory of [...memoriesShown(context), ...learnedHere]) {
    drawn.set(memory.databaseId, drawn.get(memory.databaseId) ?? memory);
  }
  for (const memory of drawn.values()) {
    for (const entry of [...(memory.firstLook?.entries ?? []), ...memory.entries, ...memory.addedLater]) {
      const number = context.ids.entries.get(entry.databaseId);
      if (number !== undefined && !handles.has(`E${number}`)) {
        handles.set(`E${number}`, { entry: entry.databaseId, shownIn: memory.databaseId });
      }
    }
  }

  const message = (number: number): Named | null => {
    const id = messageId(number);
    return id === null ? null : { source: messageKeptAs(id) };
  };
  const held = (source: Source): Named | null => {
    // (a `discuss` that sent a message stands for that message)
    const sent = /^C(\d+)$/.exec(source.attrs["sent"] ?? "");
    const kept = keptAs(source);
    return sent !== null ? message(Number(sent[1])) : kept === null ? null : { source: kept };
  };
  const results = new Map(
    context.blocks.flatMap((block) => (block.kind === "result" ? [[block.callId, block] as const] : [])),
  );
  for (const [i, call] of context.blocks.filter((block) => block.kind === "call").entries()) {
    const asked = recallAsked(call);
    const result = results.get(call.id);
    handles.set(
      `T${i + 1}`,
      asked !== null ? { source: metKeptAs(asked) } : result === undefined ? null : held(result),
    );
  }
  for (const source of [...results.values(), ...context.sources]) {
    if (source.is !== null) {
      handles.set(`S${source.id}`, held(source));
    }
  }
  for (const one of context.blocks.flatMap((block) => (block.kind === "notifications" ? block.of : []))) {
    handles.set(`C${one.id}`, message(one.id));
  }
  return handles;
}

/**
 * The opening of the working that came next, as the jotting call is shown it in `<after>`: the first reasoning after
 * the region, its whole paragraphs up to the first that reaches `AFTER_WORDS` words, `…` after where it was cut. Null
 * where nothing after the region has any.
 */
function afterOpening(after: readonly Block[]): { working: string } | null {
  const working = after
    .flatMap((block) => (block.kind === "reasoning" ? [block.text.trim()] : []))
    .find((one) => one !== "");
  if (working === undefined) {
    return null;
  }
  const paragraphs = xmlText(working)
    .split(/\n\s*\n/)
    .filter((one) => one.trim() !== "");
  const took: string[] = [];
  let words = 0;
  for (const one of paragraphs) {
    took.push(one);
    words += one.split(/\s+/).filter((word) => word !== "").length;
    if (words >= AFTER_WORDS) {
      break;
    }
  }
  return { working: took.join("\n\n") + (took.length === paragraphs.length ? "" : "\n…") };
}
