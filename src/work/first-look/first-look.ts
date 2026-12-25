/**
 * A source's first look: when the thinker first meets a source, a small model reads it and writes what it would carry
 * away (`read.ts`), and then checks what it wrote against the source (`check.ts`). What it keeps waits for the region
 * that met the source, whose learning writes it.
 *
 * What the thinker asked its memory for, and what it sent, are its own words come back: their look is a brief one, asked
 * at low effort.
 */

import { secondsOf } from "../../lib/dates.ts";
import { xmlOf } from "../../lib/xml.ts";
import { prepareAlone } from "../../shared/context/prepare.ts";
import { renderMemories } from "../../shared/context/render.ts";
import type { Asking } from "../../shared/look.ts";
import { argumentsOf } from "../../shared/tools/results.ts";
import type { FirstLook, Met } from "../../shared/work-steps.ts";
import { DRAWN_AS } from "../../thinker/ask-model.ts";
import { generated, type Thinking } from "../../thinker/room.ts";
import type { Met as MetInWork } from "../work.ts";
import { check } from "./check.ts";
import { read } from "./read.ts";

/** `began`: when the thinker began the bit of work that met it, in seconds; both reads are dated by it. A source that
 * came back empty, or that the store has a memory of, is not read. */
export async function firstLook(
  model: Asking,
  met: Met,
  began: number,
  hasMemory: (source: Met["source"]) => boolean,
  stop: AbortSignal,
): Promise<FirstLook> {
  if (met.text.trim() === "" || hasMemory(met.source)) {
    return { ...met, kept: null };
  }
  const wrote = await read(model, met, began, stop);
  const nothing = wrote.lines.length === 0 && wrote.description === null;
  return { ...met, kept: nothing ? wrote : await check(model, met, began, wrote, stop) };
}

/** When the thinker began the bit of work a source was met in: the piece of its thinking, as it is divided. (It has
 * written nothing in it yet: when the source came.) */
export function beganWork({ source, at }: MetInWork, thinking: Thinking): number {
  const from = thinking.divisions.findLast((division) => division <= at) ?? 0;
  return secondsOf(generated(thinking, from, Number.POSITIVE_INFINITY).began ?? source.at);
}

/** A source as its look takes one: the call that brought it, exactly as the thinker made it, and what came back.
 * `message`: where it is one, the message whole, as the thinker was shown it. */
export function metOf(
  met: MetInWork,
  thinking: Thinking,
  message?: Readonly<{ id: string; text: string; shown: string }>,
): Met {
  const { source, at } = met;
  if (source.is === "message") {
    const said = message ?? { id: String(source.id), text: source.text, shown: source.text };
    return {
      source: { kind: "message", id: said.id },
      block: at,
      text: said.text,
      shown: said.shown,
      at: secondsOf(source.at),
    };
  }
  const made = thinking.context.blocks.find((block) => block.kind === "result" && block.callId === met.callId);
  const call = thinking.context.blocks.find((block) => block.kind === "call" && block.id === met.callId);
  // (a recall's result is its words and then the memories it brought back, as the thinker was shown them)
  const recalled = made?.kind === "result" && made.recalled !== null ? made.recalled : [];
  const brought = renderMemories(prepareAlone(recalled, thinking.context.ids), DRAWN_AS).map((one) => xmlOf(one));
  return {
    source:
      source.is === "file"
        ? { kind: "file", path: source.attrs["path"] ?? "" }
        : { kind: "result", tool: source.attrs["tool"] ?? "", arguments: argumentsOf(source) },
    block: at,
    ...(call?.kind === "call" ? { call: { id: call.id, name: call.name, args: call.args } } : {}),
    text: [...(source.text === "" ? [] : [source.text]), ...brought].join("\n"),
    at: secondsOf(source.at),
  };
}
