/**
 * Memories as a model was sent them, read from their text. It is XML in form only: an entry's words stand as they were
 * written, with any `<` or `&` of the code they quote, so an XML reader refuses much of it. Here a tag counts only
 * where the harness puts one, at the start of a line, and what holds words is read to its own end and no further.
 */

import { xmlUnescape } from "../../src/lib/xml.ts";

export type Part = { tag: string; attributes: [string, string][]; holds: (Part | string)[] };

/** What holds words and no elements. */
const WORDS = ["entry", "gist", "working", "reasoning", "message", "call", "result", "wrote"];
const OPENS = /^[ \t]*<([a-z][a-z_]*)((?:\s+[a-z][\w-]*="[^"]*")*)\s*(\/?)>/;

/** The elements in a text, one within another (null: it is not whole, or is not made of them). */
export function partIn(text: string): Part | null {
  const root: Part = { tag: "", attributes: [], holds: [] };
  const open = [root];
  let at = 0;
  while (at < text.length) {
    const top = open.at(-1) ?? root;
    const rest = text.slice(at);
    const closes = top === root ? null : new RegExp(`^\\s*</${top.tag}>\\n?`).exec(rest);
    if (closes !== null) {
      open.pop();
      at += closes[0].length;
      continue;
    }
    const opens = OPENS.exec(rest);
    if (opens !== null) {
      const [whole, tag = "", given = "", empty] = opens;
      const attributes = [...given.matchAll(/([a-z][\w-]*)="([^"]*)"/g)].map(
        ([, name = "", value = ""]): [string, string] => [name, xmlUnescape(value)],
      );
      const part: Part = { tag, attributes, holds: [] };
      const end = rest.indexOf(`</${tag}>`, whole.length);
      if (empty === "/" || end >= 0) {
        top.holds.push(part);
        at += whole.length;
        if (empty !== "/" && WORDS.includes(tag)) {
          part.holds.push(xmlUnescape(rest.slice(whole.length, end).trim()));
          at += end - whole.length + tag.length + 3;
        } else if (empty !== "/") {
          open.push(part);
        }
        // (the end of the line it is on is no words of anyone's)
        at += text[at] === "\n" ? 1 : 0;
        continue;
      }
    }
    // words: to the end of the line, or to the end of what they are in, where that comes first
    const line = rest.indexOf("\n") < 0 ? rest.length : rest.indexOf("\n") + 1;
    const close = top === root ? -1 : rest.indexOf(`</${top.tag}>`);
    const to = close > 0 && close < line ? close : line;
    const last = top.holds.at(-1);
    const said = xmlUnescape(rest.slice(0, to));
    if (typeof last === "string") {
      top.holds[top.holds.length - 1] = last + said;
    } else if (said.trim() !== "") {
      top.holds.push(said);
    }
    at += to;
  }
  const [only] = root.holds;
  return open.length === 1 && root.holds.length === 1 && typeof only === "object" ? only : null;
}
