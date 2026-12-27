import { timeInWords, timeToTheMinute } from "../../lib/dates.ts";
import { type XmlNode, xmlEl, xmlOf, xmlWrapper } from "../../lib/xml.ts";
import type {
  Config,
  Notification,
  OpenedMessage,
  PreparedEntry,
  PreparedGroup,
  PreparedMemory,
  PreparedMemoryChunk,
  PreparedResult,
  PreparedSource,
  PreparedStretch,
} from "./types.ts";

// what a memory's `shown` says of each level
const SHOWN = { whole: "whole", summary: "summary only", gist: "gist only", line: "line only" };

// a view's memories as XML, each in turn, a cluster's inside its own tag; then those only listed, a line each, in a
// section of their own at the end
export function renderMemories(chunks: PreparedMemoryChunk[], config: Config): XmlNode[] {
  const isListed = (chunk: PreparedMemory | PreparedStretch): chunk is PreparedMemory =>
    !("memories" in chunk) && chunk.level === "line";
  const draw = (chunk: PreparedMemory | PreparedStretch): XmlNode[] => {
    if (isListed(chunk)) {
      return [];
    }
    if (!("memories" in chunk)) {
      return [renderMemory(chunk, config)];
    }
    // (pointers alone are no stretch: each stands by itself)
    return chunk.memories.every((memory) => memory.pointer)
      ? chunk.memories.map((memory) => renderMemory(memory, config))
      : [renderStretch(chunk, "stretch", config) ?? []].flat();
  };

  const drawn = chunks.flatMap((chunk) => {
    if (!("cluster" in chunk)) {
      return draw(chunk);
    }
    // (a cluster with nothing left to draw is not drawn)
    const inside = chunk.cluster.flatMap(draw);
    return inside.length === 0 ? [] : [el("cluster", {}, inside)];
  });
  const lines = chunks
    .flatMap((chunk) => ("cluster" in chunk ? chunk.cluster : [chunk]))
    .filter(isListed)
    .map((memory) => (typeof memory.content === "string" ? `- M${memory.id} | ${memory.content}` : `- M${memory.id}`));

  // (its tags each on a line of their own, a listed memory a line between them)
  return lines.length === 0 ? drawn : [...drawn, el("also_came_to_mind", {}, [], `\n${lines.join("\n")}\n`)];
}

// a run of regions: its memories' ids, when it began and ended, and what is inside. Null: it holds no memory
export function renderStretch(
  stretch: PreparedStretch,
  tag: "stretch" | "recent_history",
  config: Config,
): XmlNode | null {
  if (stretch.memories.length === 0) {
    return null;
  }
  const attrs = {
    [`${config.idName}s`]: stretch.memories.map((memory) => `M${memory.id}`).join(", "),
    ...stretch.attrs,
  };
  // each region's entries, flat. A region keeps its own element where the reader is shown them apart, where it is
  // shown by its summary (an older chat's save may have one), and where it has lost entries (which only its own element
  // can say). The entries are read
  // one after another, so a time is said once across the regions too
  const said = { last: undefined };
  const inside = timesSaidOnce(stretch.memories, config, said).flatMap((memory) => {
    if (config.apart || typeof memory.content === "string" || memory.removed.length > 0) {
      return [renderMemory(memory, config)];
    }
    return (memory.content ?? []).map((one) => renderInside(one, config));
  });
  return { ...el(tag, attrs, inside), wrapper: true };
}

// a memory: its own element, or its pointer with what has changed in it
export function renderMemory(given: PreparedMemory, config: Config): XmlNode {
  const [memory = given] = timesSaidOnce([given], config, { last: undefined });
  const inside: XmlNode[] = [];
  if (typeof memory.content === "string") {
    inside.push(el(memory.level === "gist" ? "gist" : "summary", {}, [], memory.content));
  } else {
    inside.push(...(memory.content ?? []).map((one) => renderInside(one, config)));
  }
  if (memory.removed.length > 0) {
    inside.push(
      el(
        "no_longer_in_memory",
        {},
        memory.removed.map((id) => el("entry", { ref: `E${id}` })),
      ),
    );
  }

  const id = `M${memory.id}`;
  return memory.pointer
    ? el("memory", { ref: id, ...memory.attrs }, inside)
    : el("memory", { [config.idName]: id, ...memory.attrs, shown: SHOWN[memory.level] }, inside);
}

// memories with `learned_at` left off any entry learned at the very time of the entry drawn just before it, so a run
// of entries learned together says when once (`said` carries the last time said from one memory to the next). A
// reader shown every time is given them as they are
function timesSaidOnce(
  memories: PreparedMemory[],
  config: Config,
  said: { last: string | undefined },
): PreparedMemory[] {
  if (config.everyLearnedAt) {
    return memories;
  }
  const once = (entry: PreparedEntry): PreparedEntry => {
    const { learned_at, ...rest } = entry.attrs;
    if (learned_at === undefined) {
      return entry;
    }
    const repeated = learned_at === said.last;
    said.last = learned_at;
    return repeated ? { ...entry, attrs: rest } : entry;
  };
  return memories.map((memory) =>
    typeof memory.content === "string" || memory.content === null
      ? memory
      : {
          ...memory,
          content: memory.content.map((one) =>
            "group" in one ? { ...one, entries: one.entries.map(once) } : once(one),
          ),
        },
  );
}

// what stands inside a memory: an entry, or a group of them in a tag of their own
function renderInside(one: PreparedEntry | PreparedGroup, config: Config): XmlNode {
  return "group" in one
    ? el(
        one.group,
        one.attrs,
        one.entries.map((entry) => renderEntry(entry, config)),
      )
    : renderEntry(one, config);
}

// an entry: its own element, or its pointer
export function renderEntry(entry: PreparedEntry, config: Config): XmlNode {
  const id = `E${entry.id}`;
  if (entry.pointer) {
    return el("entry", { ref: id });
  }
  return el("entry", { [config.idName]: id, ...entry.attrs }, [], entry.text ?? "");
}

// what a source's time is said as: a file was opened, a tool ran
const TIME_SAID_AS = { file: "opened", result: "ran", message: "sent" };

// a source held in `<sources>`, as text: its memory beside it, where it has one, then its own element saying what it
// is and when it was opened, holding its text
export function renderSource(source: PreparedSource, config: Config): string {
  const beside = source.beside === null ? [] : [xmlOf(renderMemory(source.beside, config))];
  if (source.is === null) {
    return [...beside, source.text].join("\n");
  }
  const attrs = {
    [config.idName]: `S${source.id}`,
    ...source.attrs,
    [TIME_SAID_AS[source.is]]: timeToTheMinute(source.at),
  };
  return [...beside, xmlOf(el(source.is, attrs, [], `\n${source.text}\n`))].join("\n");
}

// a call's result where it came, as text: the tool's output as it came. Memories it brought back (a `recall`'s) are
// drawn inside it, after any words of its own, in the block a view's are drawn in. One that is kept as a source (a
// file, a tool's output, a message that was opened) ends with a notice of the id it is held by, as a tool's own
// notices are written, so it can be dismissed while it is still in view. (The memory beside it is not in here: it is
// not the tool's, and is given apart, `toMessages`.)
export function renderResult(result: PreparedResult, config: Config): string {
  const kept = result.is === null ? [] : [`[Held as S${result.id}]`];
  // (given in parts: each part, with the memory kept of it before it)
  if (result.parts !== null) {
    const each = result.parts.flatMap(({ text, memory }) => {
      const before = memory === null ? undefined : result.recalled?.[memory];
      return [...(before === undefined ? [] : renderMemories([before], config).map((one) => xmlOf(one))), text];
    });
    return [...each, ...kept].join("\n");
  }
  const recalled = result.recalled === null ? [] : renderMemories(result.recalled, config);
  const memories =
    recalled.length === 0 ? [] : [xmlOf(xmlWrapper("memories", [["drawn_at", timeInWords(result.at)]], recalled))];
  return [...(result.text === "" && memories.length > 0 ? [] : [result.text]), ...memories, ...kept].join("\n");
}

// word of messages that have arrived: each by its id, its chat, who it is from and when, and how its text starts
export function renderNotifications(notifications: Notification[], config: Config): XmlNode {
  const each = notifications.map((one) =>
    one.acknowledges !== null
      ? el("acknowledged", {
          [config.idName]: `C${one.acknowledges}`,
          in: one.in,
          from: one.from,
          sent: timeToTheMinute(one.sent),
        })
      : el(
          "message",
          {
            [config.idName]: `C${one.id}`,
            in: one.in,
            from: one.from,
            sent: timeToTheMinute(one.sent),
            to: one.to == null ? null : `C${one.to}`,
            shown: one.partial ? "in part" : null,
          },
          [],
          one.start,
        ),
  );
  return { ...el("notifications", {}, each), wrapper: true };
}

// a message opened, whole: as word of it was given, with its whole text and when it was opened. What it points at is
// said as `to`, the same in either chat
export function renderOpened(message: OpenedMessage, opened: Temporal.Instant, config: Config): XmlNode {
  return el(
    "message",
    {
      [config.idName]: `C${message.id}`,
      in: message.in,
      from: message.from,
      sent: timeToTheMinute(message.sent),
      to: message.to === null ? null : `C${message.to}`,
      speaker_suggests_recall: message.recall,
      opened: timeToTheMinute(opened),
    },
    [],
    message.text,
  );
}

// an element: its name, its attributes in the order written (one with no value is left off), and its content
function el(tag: string, attrs: Record<string, string | null>, inside: XmlNode[] = [], text = ""): XmlNode {
  return xmlEl(tag, Object.entries(attrs), text, inside);
}
