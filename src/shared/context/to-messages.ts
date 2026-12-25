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
import type { Config, Context, Message, Prepared, PreparedBlock, PreparedMemoryChunk } from "./types.ts";

// for the thinker: a prepared context as the messages a driver takes. What is ours is drawn as text (the memories,
// the sources, the recent history, a later view, what arrived, a result with its memory beside it); the thinker's own
// reasoning, words and calls go as data, gathered into one assistant message a step
export function toMessages(instructions: string, context: Context, prepared: Prepared, config: Config): Message[] {
  // one system message: the instructions, what now is and in which time zone, then what is read first. Now comes before the memories and
  // the sources, so each is read as past, and how far past
  const now = xmlEl("now", [["time_zone", timeZone()]], timeInWords(context.at));
  const memories = prepared.memories && viewBlock(prepared.memories, config);
  const sources = prepared.sources.map((source) => renderSource(source, config));
  const recent = renderStretch(prepared.recent, "recent_history", config);
  const first = [
    xmlOf(now),
    memories && xmlOf(memories),
    sources.length > 0 && `<sources>\n${sources.join("\n")}\n</sources>`,
    recent && xmlOf(recent),
  ].filter((part) => typeof part === "string");
  const messages: Message[] = [{ role: "system", content: [instructions, ...first].join("\n\n") }];

  // then the blocks, taken from the front of a queue. The summary of the region last cut leads it, as reasoning: the
  // thinker's own train of thought, carried on
  const queue: PreparedBlock[] = [...prepared.blocks];
  if (context.frontSummary !== null) {
    queue.unshift({ kind: "reasoning", text: context.frontSummary });
  }
  while (queue.length > 0) {
    // a step of the thinker's: all the reasoning at the front, then its words, then its calls
    const reasoning = take(queue, "reasoning").map((one) => one.text);
    const words = take(queue, "text").map((one) => one.text);
    const calls = take(queue, "call").map(({ kind: _, ...call }) => call);
    if (calls.length > 0) {
      messages.push({ role: "assistant", content: words.join(""), reasoning: reasoning.join("\n\n") || null, calls });
    } else if (words.length > 0) {
      // (its reasoning goes back only with a step that made a call, as its model's own transcripts have it)
      messages.push({ role: "assistant", content: words.join(""), reasoning: null, calls: [] });
    }

    // then its calls' results, each the tool's own output; and after them, apart, the memories kept of what they
    // brought, so no memory reads as part of a file or of a command's output
    const results = take(queue, "result");
    for (const result of results) {
      messages.push({ role: "tool", callId: result.callId, content: renderResult(result, config) });
    }
    // (each says which result it is of, by the id that result is held as)
    const beside = results.flatMap((result) => {
      if (result.beside === null) {
        return [];
      }
      const memory = renderMemory(result.beside, config);
      // (straight after its own id, so the ids are together)
      const [id, ...rest] = memory.attrs;
      return [{ ...memory, attrs: [...(id ? [id] : []), ["for", `S${result.id}`] as const, ...rest] }];
    });
    if (beside.length > 0) {
      messages.push({ role: "system", content: xmlOf(beside) });
    }

    // then whatever else of ours comes next
    const next = queue.at(0);
    if (next?.kind === "view") {
      const view = viewBlock(next, config);
      messages.push({ role: "system", content: view === null ? "" : xmlOf(view) });
      queue.shift();
    } else if (next?.kind === "notifications") {
      messages.push({ role: "system", content: xmlOf(renderNotifications(next.of, config)) });
      queue.shift();
    }
  }
  return messages;
}

// the blocks of one kind at the front of the queue, taken off it
function take<Kind extends PreparedBlock["kind"]>(
  queue: PreparedBlock[],
  kind: Kind,
): Extract<PreparedBlock, { kind: Kind }>[] {
  const taken: Extract<PreparedBlock, { kind: Kind }>[] = [];
  for (let next = queue.at(0); next?.kind === kind; next = queue.at(0)) {
    taken.push(next as Extract<PreparedBlock, { kind: Kind }>); // cast: its kind was just checked
    queue.shift();
  }
  return taken;
}

// a view's memories in their block, saying when it was drawn
function viewBlock(view: { at: Temporal.Instant; memories: PreparedMemoryChunk[] }, config: Config): XmlNode | null {
  return block("memories", { drawn_at: timeInWords(view.at) }, renderMemories(view.memories, config));
}

// a tag with its attributes round what is inside; null where there is nothing inside
function block(tag: string, attrs: Record<string, string>, inside: XmlNode[]): XmlNode | null {
  return inside.length === 0 ? null : xmlWrapper(tag, Object.entries(attrs), inside);
}
