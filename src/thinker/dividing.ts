/**
 * The cutter and the hold read: two reads by a small model of the thinker's work.
 *
 *   the cutter      shown the open thinking with a mark after each place a division may fall, it proposes places;
 *                   the thinking is divided at the latest it proposes
 *   the hold read   shown the thinking in its pieces, it says of each of the oldest whether it can leave now; what
 *                   may leave is the unbroken run of yes from the oldest
 *
 * Both are shown the thinker's reasoning, what it wrote and each call with what it gave back; nothing that arrived and
 * no memory, drawn by the one drawer with its calls not named (`callHandles` off).
 */

import { join } from "node:path";
import { wording } from "../lib/wording.ts";
import { xmlEl, xmlOf } from "../lib/xml.ts";
import { logFor } from "../log/log.ts";
import { prepare } from "../shared/context/prepare.ts";
import { blockWriter } from "../shared/context/to-xml.ts";
import type { Block, Context } from "../shared/context/types.ts";
import { type Asking, look } from "../shared/look.ts";
import { notListed } from "../shared/tools/checked.ts";
import { toolSpec } from "../shared/tools/specs.ts";
import { DRAWN_AS } from "./ask-model.ts";
import type { Region, Thinking } from "./room.ts";

const log = logFor("thinker");

const PROMPTS = join(import.meta.dir, "prompts");
const INSTRUCTIONS = join(import.meta.dir, "instructions");

/** The cutter's instructions and its one tool, `cut`, read fresh. */
const cutterTold = () => ({
  instructions: wording(INSTRUCTIONS, "side"),
  tools: [
    toolSpec(PROMPTS, "cut", {
      properties: { place: { type: "integer" }, why: { type: "string" } },
      required: ["place", "why"],
      closed: true,
    }),
  ],
});

/** The hold read's instructions and its one tool, `blocks_to_cut`, read fresh. The ids shown are not in its schema, so
 * the tools are the same on every read. */
const holdTold = () => ({
  instructions: wording(INSTRUCTIONS, "hold"),
  tools: [
    toolSpec(PROMPTS, "blocks_to_cut", {
      properties: {
        block: { type: "string" },
        why: { type: "string" },
        now: { type: "string", enum: ["yes", "hold"] },
      },
      required: ["block", "why", "now"],
      closed: true,
    }),
  ],
});

/**
 * The cutter: where the open thinking divides -> the place, as so many blocks of the thinking from its beginning;
 * null where it proposes none (it is asked again once the thinking has grown). A place it names that was not marked
 * is dropped. A look that breaks off at a stop keeps the places it had.
 */
export function askCutterWith(model: Asking) {
  return async (thinking: Thinking, stop: AbortSignal): Promise<number | null> => {
    const { context, left, divisions } = thinking;
    const openFrom = Math.max(0, (divisions.at(-1) ?? left) - left);
    const open = context.blocks.slice(openFrom);
    const places = placesIn(open);
    const drawn = workDrawn(context, openFrom, context.blocks.length);
    const view = drawn
      .flatMap((text, at) => {
        const k = places.indexOf(at + 1) + 1;
        return [...(text === "" ? [] : [text]), ...(k === 0 ? [] : [xmlOf(xmlEl("place", [["n", String(k)]], ""))])];
      })
      .join("\n");
    const found: number[] = [];
    const whys: { place: number; why: string }[] = [];
    await look(
      model,
      {
        ...cutterTold(),
        view,
        take(call) {
          const place = Number(call.args["place"]);
          if (place >= 1 && place <= places.length) {
            found.push(place);
            whys.push({ place, why: String(call.args["why"] ?? "").trim() });
          }
          return undefined;
        },
        asWritten: true,
        whenCut: "ends",
      },
      stop,
    ).catch((error: unknown) => {
      if (!stop.aborted || found.length === 0) {
        throw error;
      }
    });
    log.happened("the cutter proposed places", { places: whys });
    // (the latest place proposed: the thinking is divided there)
    const kept = Math.max(0, ...found.map((k) => places[k - 1] ?? 0));
    return kept === 0 ? null : left + openFrom + kept;
  };
}

/**
 * Where a division may fall in the open thinking, oldest first, each as how many of its blocks come before it: at the
 * end of a call's results, and after a reply that made no call.
 */
export function placesIn(open: readonly Block[]): number[] {
  return open.flatMap((block, at) => {
    const next = open[at + 1];
    const afterResults = block.kind === "result" && next?.kind !== "result";
    const afterWords =
      (block.kind === "text" || block.kind === "reasoning") && next?.kind !== "text" && next?.kind !== "call";
    return afterResults || afterWords ? [at + 1] : [];
  });
}

/**
 * The hold read: of these regions, which could leave, how many of the context's blocks may be let go. It is asked
 * once of every such region, each shown as one block with an id (`B1`, from the oldest); the thinking after them is
 * shown in its pieces with none, the open thinking last. It ends once each id has an answer; an id with none is held.
 * No call at all: asked once more with its call required; none then either, it fails.
 */
export function askWhatMayLeaveWith(model: Asking) {
  return async (thinking: Thinking, asked: readonly Region[], stop: AbortSignal): Promise<number> => {
    const { context, left, divisions } = thinking;
    if (asked.length === 0) {
      return 0;
    }
    const ids = asked.map((_, at) => `B${at + 1}`);
    const lastAsked = asked.at(-1)?.to ?? left;
    // the pieces after the regions asked about, by where each ends, then the open thinking
    const later = divisions.filter((division) => division > lastAsked);
    const piece = (from: number, to: number, attr: string): string =>
      [`<block${attr}>`, ...workDrawn(context, from - left, to - left).filter((text) => text !== ""), "</block>"].join(
        "\n",
      );
    const end = left + context.blocks.length;
    const view = [
      ...(context.frontSummary === null ? [] : [xmlOf(xmlEl("summary", [], context.frontSummary))]),
      ...asked.map((region, at) => piece(region.from, region.to, ` id="${ids[at] ?? ""}"`)),
      ...later.map((to, at) => piece(later[at - 1] ?? lastAsked, to, "")),
      ...((later.at(-1) ?? lastAsked) < end ? [piece(later.at(-1) ?? lastAsked, end, ' live="yes"')] : []),
    ].join("\n");

    const said = new Map<string, boolean>();
    const whys = new Map<string, string>();
    const take = (call: { args: Readonly<Record<string, unknown>> }): string | undefined => {
      const block = String(call.args["block"]);
      if (!ids.includes(block)) {
        return notListed("block", ids);
      }
      said.set(block, call.args["now"] === "yes");
      whys.set(block, String(call.args["why"] ?? "").trim());
      return undefined;
    };
    const asking = { ...holdTold(), view, take, asWritten: true, endsOnDone: true, whenCut: "ends" } as const;
    await look(model, { ...asking, done: () => ids.every((id) => said.has(id)) }, stop);
    if (said.size === 0) {
      await look(model, { ...asking, require: () => "blocks_to_cut", done: () => said.size > 0 }, stop);
    }
    if (said.size === 0) {
      throw new Error("the hold read made no call, asked twice (the second time with its call required)");
    }
    const answers = asked.map((region, at) => ({
      region,
      cut: said.get(ids[at] ?? "") === true,
      why: whys.get(ids[at] ?? "") ?? "",
    }));
    log.happened("the hold read said what may leave", { regions: answers });
    // what may leave: the unbroken run of yes from the oldest
    const held = ids.findIndex((id) => said.get(id) !== true);
    const letGo = held === -1 ? asked.length : held;
    return letGo === 0 ? 0 : (asked[letGo - 1]?.to ?? left) - left;
  };
}

/**
 * The thinker's work from one block of its context up to another, as the drawer writes it for a reader that points at
 * no call, a text for each block; "" for what these reads are not shown (a memory view; word of messages; a result,
 * which is inside its call).
 */
export function workDrawn(context: Context, from: number, to: number): string[] {
  const blocks = prepare(context).blocks;
  const write = blockWriter(blocks, DRAWN_AS);
  return blocks.slice(from, to).map((block) => {
    if (block.kind === "view" || block.kind === "notifications") {
      return "";
    }
    // (a call's own text alone: the memory kept of what it brought is not the thinker's work)
    return write(block)[0] ?? "";
  });
}
