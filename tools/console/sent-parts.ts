/** What a request to a model is made of: each part of its text, in order, with what it is. */

import type { Look } from "./types.ts";

export type Kind =
  | "instructions"
  | "memory"
  | "recent"
  | "sources"
  | "work"
  | "results"
  | "arrived"
  | "asked"
  | "tools";
export type Piece = { kind: Kind; name: string; text: string };

type Fields = Record<string, unknown>;
export const fields = (value: unknown): Fields =>
  typeof value === "object" && value !== null ? (value as Fields) : {}; // cast: an object, checked
const written = (value: unknown): string =>
  typeof value === "string" ? value : value === null || value === undefined ? "" : JSON.stringify(value, null, 2);

/** What an element the harness puts round something is, by its name. Any other is part of what was asked. */
const KINDS: Record<string, Kind> = {
  example: "instructions",
  example_text: "instructions",
  example_jottings: "instructions",
  memories: "memory",
  memory: "memory",
  memory_view: "memory",
  stretch: "memory",
  area: "memory",
  cluster: "memory",
  to_summarise: "memory",
  tied_elsewhere: "memory",
  recent_history: "recent",
  sources: "sources",
  source: "sources",
  notifications: "arrived",
  message: "arrived",
  acknowledged: "arrived",
  shared: "arrived",
  stopped: "arrived",
  summary: "work",
  working: "work",
  work: "work",
  region: "work",
  thinking: "work",
  reasoning: "work",
  call: "work",
  result: "results",
};
/** Elements that only hold others. */
const HOLDERS = ["provided"];

/** Where the element opened at `from` ends (null: it does not). */
function endOf(text: string, from: number, tag: string): number | null {
  const ends = new RegExp(`<(/?)${tag}(?=[\\s/>])[^>]*?(/?)>`, "g");
  ends.lastIndex = from;
  let deep = 0;
  for (let one = ends.exec(text); one !== null; one = ends.exec(text)) {
    deep += one[1] === "/" ? -1 : one[2] === "/" ? 0 : 1;
    if (deep === 0) {
      return ends.lastIndex;
    }
  }
  return null;
}

/** What the harness puts in a call's result: the rest of one is as its tool gave it, whatever is in it. */
const IN_RESULTS = ["memories", "message", "notifications", "shared"];

/** What memories that a call asked for are called. */
export const RECALLED = "recalled memories";

/** A text's elements, those that begin a line, and the words between them. `only`: no others are told apart. */
function split(text: string, words: Kind, name: string, only?: readonly string[]): Piece[] {
  const pieces: Piece[] = [];
  const say = (part: string): void => {
    if (part.trim() !== "") {
      pieces.push({ kind: words, name, text: part.trim() });
    }
  };
  const unclosed = new Set<string>();
  const opens = /^[ \t]*<([a-z][\w-]*)(?=[\s/>])/gm;
  let done = 0;
  for (let one = opens.exec(text); one !== null; one = opens.exec(text)) {
    const tag = one[1] ?? "";
    const from = one.index + one[0].indexOf("<");
    const known = (only?.includes(tag) ?? (tag in KINDS || HOLDERS.includes(tag))) && !unclosed.has(tag);
    const to = known ? endOf(text, from, tag) : null;
    if (to === null) {
      if (known) {
        unclosed.add(tag);
      }
      continue;
    }
    say(text.slice(done, from));
    const whole = text.slice(from, to);
    if (HOLDERS.includes(tag)) {
      pieces.push(...split(whole.slice(whole.indexOf(">") + 1, whole.lastIndexOf("<")), words, name));
    } else {
      // (memories a call gave back are what it recalled)
      const name = tag === "memories" && words === "results" ? RECALLED : tag.replaceAll("_", " ");
      pieces.push({ kind: KINDS[tag] ?? words, name, text: whole });
    }
    done = to;
    opens.lastIndex = to;
  }
  say(text.slice(done));
  return pieces;
}

/** One message, in either provider's form. `first`: the one the instructions are in. */
export function piecesOf(message: unknown, first = false): Piece[] {
  const { role, content, reasoning, tool_calls } = fields(message);
  const own = role === "assistant" || role === undefined;
  const words: Kind = first ? "instructions" : own ? "work" : role === "tool" ? "results" : "asked";
  const name = first ? "instructions" : own ? "its words" : role === "tool" ? "a call's result" : "asked";
  const blocks = Array.isArray(content) ? content.map(fields) : [{ type: "text", text: content }];
  const work = (called: string, value: unknown): Piece[] =>
    written(value) === "" ? [] : [{ kind: "work", name: called, text: written(value) }];
  return [
    ...work("its reasoning", reasoning),
    ...blocks.flatMap((one): Piece[] => {
      if (one.type === "thinking") {
        return work("its reasoning", one.thinking);
      }
      if (one.type === "tool_use") {
        return work(`its call, ${written(one.name)}`, one.input);
      }
      if (one.type === "tool_result") {
        const inner = Array.isArray(one.content)
          ? one.content.map((each) => written(fields(each).text)).join("\n")
          : one.content;
        return split(written(inner), "results", "a call's result", IN_RESULTS);
      }
      return own
        ? work(name, one.text)
        : split(written(one.text), words, name, words === "results" ? IN_RESULTS : undefined);
    }),
    ...(Array.isArray(tool_calls) ? tool_calls : []).flatMap((one) => {
      const { name: called, arguments: args } = fields(fields(one).function);
      return work(`its call, ${written(called)}`, args);
    }),
  ];
}

/** All that a request sent, in the order the model read it. */
export function partsOf(sent: unknown): Piece[] {
  const { system, messages, tools } = fields(sent);
  const list = Array.isArray(messages) ? messages : [];
  const all = system === undefined ? list : [{ role: "system", content: system }, ...list];
  return [
    ...(Array.isArray(tools) && tools.length > 0
      ? [{ kind: "tools", name: `${tools.length} tools`, text: written(tools) } as const]
      : []),
    ...all.flatMap((one, n) => piecesOf(one, n === 0)),
  ];
}

/** A call a model made, and what came back of it (null: nothing yet). */
export type Did = { name: string; args: Fields; came: string | null };
/** A conversation's turns: what the model was given, and what it then thought, said and did. */
export type Turn = { is: "given"; pieces: Piece[] } | { is: "reply"; thought: string; said: string; did: Did[] };

/** A whole conversation, from its newest request and what that was answered: each call beside what came back of it. */
export function turnsOf(sent: unknown, answer: unknown): Turn[] {
  const { messages } = fields(sent);
  const { choices } = fields(answer);
  const last = Array.isArray(choices) ? fields(choices[0]).message : answer;
  const byId = new Map<string, Did>();
  const turns: Turn[] = [];
  const give = (pieces: Piece[]): void => {
    if (pieces.length > 0) {
      turns.push({ is: "given", pieces });
    }
  };
  give(partsOf({ ...fields(sent), messages: [] }));
  for (const message of [...(Array.isArray(messages) ? messages : []), ...(answer === null ? [] : [last])]) {
    const { role, content, reasoning, tool_calls, tool_call_id } = fields(message);
    const blocks: Fields[] = Array.isArray(content) ? content.map(fields) : [{ type: "text", text: content }];
    if (role === "assistant" || role === undefined) {
      const of = (type: string, field: string): string =>
        blocks.flatMap((one) => (one.type === type ? [written(one[field])] : [])).join("\n\n");
      const did: Did[] = [];
      const doing = (id: unknown, name: unknown, args: unknown): void => {
        const one = { name: written(name), args: fields(typeof args === "string" ? parsed(args) : args), came: null };
        did.push(one);
        byId.set(written(id), one);
      };
      for (const one of blocks.filter((one) => one.type === "tool_use")) {
        doing(one.id, one.name, one.input);
      }
      for (const one of Array.isArray(tool_calls) ? tool_calls.map(fields) : []) {
        doing(one.id, fields(one.function).name, fields(one.function).arguments);
      }
      turns.push({
        is: "reply",
        thought: written(reasoning) || of("thinking", "thinking"),
        said: of("text", "text"),
        did,
      });
      continue;
    }
    const results = role === "tool" ? [{ tool_use_id: tool_call_id, content }] : [];
    for (const one of [...results, ...blocks.filter((one) => one.type === "tool_result")]) {
      const call = byId.get(written(one.tool_use_id));
      if (call !== undefined) {
        const inner = Array.isArray(one.content)
          ? one.content.map((each) => written(fields(each).text))
          : [one.content];
        call.came = inner.map(written).join("\n");
      }
    }
    if (role !== "tool") {
      const words = blocks.filter((one) => one.type !== "tool_result");
      give(words.length === 0 ? [] : piecesOf({ role, content: words }, role === "system"));
    }
  }
  return turns;
}
const parsed = (json: string): unknown => {
  try {
    return JSON.parse(json);
  } catch {
    return { given: json };
  }
};

/** How much there is of each kind, in characters, in the order each first comes. */
export function sharesOf(pieces: readonly Piece[]): { kind: Kind; size: number }[] {
  const sizes = new Map<Kind, number>();
  for (const { kind, text } of pieces) {
    sizes.set(kind, (sizes.get(kind) ?? 0) + text.length);
  }
  return [...sizes].map(([kind, size]) => ({ kind, size }));
}

/** What the memories made at a cut are called. */
export const BIG_VIEW = "big view";
const BROUGHT: Record<string, string> = {
  "choosing a view": BIG_VIEW,
  "a small look": "small look",
  "looking for a cue": "from a cue",
};
/** The look that brought each block of memories among these (null: not one, or not known): the one that had just ended
 * when it was drawn, which it says to the second; where two had, a big view comes first, and no look is two
 * blocks. `clock`: a time as the blocks say it. */
export function looksIn(
  pieces: readonly Piece[],
  looks: readonly Look[],
  began: number,
  clock: (at: number) => string,
): (Look | null)[] {
  const byTime = new Map<string, Look[]>();
  for (const look of looks) {
    if (look.ended !== null && look.ended <= began + 1) {
      // (it is drawn as the look ends, which may be a second on)
      for (const at of new Set([clock(look.ended), clock(look.ended + 1)])) {
        byTime.set(at, [...(byTime.get(at) ?? []), look]);
      }
    }
  }
  const taken = new Set<number>();
  return pieces.map((one) => {
    if (one.name !== "memories") {
      return null;
    }
    const drawn = /^\s*<memories drawn_at="[^"]*(\d\d:\d\d:\d\d)"/.exec(one.text)?.[1] ?? "";
    const could = (byTime.get(drawn) ?? []).filter((look) => !taken.has(look.id));
    const look = could.find((each) => BROUGHT[each.what] === BIG_VIEW) ?? could[0];
    if (look === undefined) {
      return null;
    }
    taken.add(look.id);
    return look;
  });
}
/** What each of those is called. */
export const broughtBy = (...given: Parameters<typeof looksIn>): (string | null)[] =>
  looksIn(...given).map((look) => (look === null ? null : (BROUGHT[look.what] ?? null)));
