import { timeInWords } from "../../lib/dates.ts";
import { type XmlNode, xmlEl, xmlOf, xmlWrapper } from "../../lib/xml.ts";
import { timeZone } from "../../lib/zone.ts";
import {
  renderMemories,
  renderMemory,
  renderNotifications,
  renderResult,
  renderSource,
  renderStretch,
} from "./render.ts";
import type { Config, Context, Prepared, PreparedBlock } from "./types.ts";

// for a reader that is shown the thinker's context as material (learning): the prepared context as one text of XML.
// What the thinker was sent as text is drawn as it was (the memories, the sources, the recent history, a later view,
// what arrived); its own reasoning, words and calls, which it was sent as data, are written out too, each call with
// what it gave back inside it. `learningFrom`: the blocks the reader is to learn from, by where they start and end
// among the context's blocks, marked off in a tag of their own with the id of the memory they will become and when
// the thinker was at work on them (`began`, `ended`; `ended` null: not known)
export function toXml(
  context: Context,
  prepared: Prepared,
  config: Config,
  learningFrom?: {
    start: number;
    end: number;
    memory: number;
    began: Temporal.Instant;
    ended: Temporal.Instant | null;
  },
): string {
  const memories = prepared.memories;
  const sources = prepared.sources.map((source) => renderSource(source, config));
  const recent = renderStretch(prepared.recent, "recent_history", config);
  const first = [
    xmlOf(xmlEl("now", [["time_zone", timeZone()]], timeInWords(context.at))),
    memories && xmlOf(view(memories.at, renderMemories(memories.memories, config))),
    sources.length > 0 && `<sources>\n${sources.join("\n")}\n</sources>`,
    recent && xmlOf(recent),
  ].filter((part) => typeof part === "string");

  // the work: the summary of the region last cut leads it, as the thinker's own reasoning
  const front: PreparedBlock[] =
    context.frontSummary === null ? [] : [{ kind: "reasoning", text: context.frontSummary }];
  const blocks = prepared.blocks;
  const write = blockWriter(blocks, config);

  const written = (some: PreparedBlock[]): string[] => some.flatMap(write);
  const work =
    learningFrom === undefined
      ? written([...front, ...blocks])
      : [
          ...written([...front, ...blocks.slice(0, learningFrom.start)]),
          `<learning_from ${config.idName}="M${learningFrom.memory}" kind="experience" ${timesOf(learningFrom)}>`,
          ...written(blocks.slice(learningFrom.start, learningFrom.end)),
          "</learning_from>",
          ...written(blocks.slice(learningFrom.end)),
        ];
  return [...first, ["<work>", ...work, "</work>"].join("\n")].join("\n\n");
}

// how a block of the thinker's work is written for a reader: its reasoning in `<working>`, what it wrote in `<wrote>`,
// a call with what it gave back inside it and then the memory kept of that, a view and word of messages as it was
// sent them. A result is written inside its call, so by itself it is nothing
export function blockWriter(blocks: PreparedBlock[], config: Config): (block: PreparedBlock) => string[] {
  const results = new Map(blocks.flatMap((block) => (block.kind === "result" ? [[block.callId, block] as const] : [])));
  let calls = 0;
  return (block) => {
    if (block.kind === "reasoning") {
      return [xmlOf(xmlEl("working", [], block.text))];
    }
    if (block.kind === "text") {
      return [xmlOf(xmlEl("wrote", [], block.text))];
    }
    if (block.kind === "view") {
      return [xmlOf(view(block.at, renderMemories(block.memories, config)))];
    }
    if (block.kind === "notifications") {
      return [xmlOf(renderNotifications(block.of, config))];
    }
    if (block.kind === "result") {
      return []; // (written inside its call)
    }
    // a call, by the handle the reader may name it by, with what it gave back; then the memory kept of that, apart
    calls += 1;
    const attrs = [
      ...(config.callHandles ? [[config.idName, `T${calls}`] as const] : []),
      ["tool", block.name] as const,
      ["arguments", JSON.stringify(block.args)] as const,
    ];
    const result = results.get(block.id);
    const call = xmlOf(xmlEl("call", attrs, result === undefined ? "" : renderResult(result, config)));
    const beside = result?.beside ? [xmlOf(withFor(renderMemory(result.beside, config), result.id))] : [];
    return [call, ...beside];
  };
}

// a view's memories in their block, saying when it was drawn
function view(at: Temporal.Instant, inside: XmlNode[]): XmlNode {
  return xmlWrapper("memories", [["drawn_at", timeInWords(at)]], inside);
}

// a memory saying which result it is of, straight after its own id
function withFor(memory: XmlNode, source: number): XmlNode {
  const [id, ...rest] = memory.attrs;
  return { ...memory, attrs: [...(id ? [id] : []), ["for", `S${source}`], ...rest] };
}

// when a region began and ended, as attributes: the end only where it is known and reads differently from the start
function timesOf({ began, ended }: { began: Temporal.Instant; ended: Temporal.Instant | null }): string {
  const start = timeInWords(began);
  const end = ended === null ? start : timeInWords(ended);
  return end === start ? `start="${start}"` : `start="${start}" end="${end}"`;
}
