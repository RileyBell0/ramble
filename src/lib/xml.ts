/**
 * The one place a view's XML is made, for a model to read. A small serializer of its own, kept behind this one file so it
 * can be swapped: common writing libraries do not clean the text or check the names as the standard asks.
 *
 * What it does, by XML 1.0 (fifth edition):
 * - **names**: every element and attribute name is checked as an XML name with no colon (`nameOk`); a name that is not
 *   one is a fault in the caller and throws, as does an attribute given twice.
 * - **text**: written as it came, nothing escaped, since text that is itself XML or code reads badly escaped; so a text
 *   holding its own element's closing tag is not guarded against.
 * - **attribute values**: `&`, `<`, `>` and `"` escaped; a line feed, tab and carriage return as character references
 *   (`&#10;` `&#9;` `&#13;`), so a reader gives them back rather than spaces.
 * - **verbatim text** (a tool's result, a message, an answer, a file's text: `cdata`): in a CDATA section, so the words
 *   reach a model exactly as they were, with nothing escaped; a `]]>` inside is split across two sections, and a
 *   carriage return stands between two sections as `&#13;`.
 * - **characters XML 1.0 cannot hold** in any form (the C0 controls but tab, line feed and carriage return; U+FFFE,
 *   U+FFFF; a lone surrogate): written out as their code (`\x1b`, `\ufffe`, `\ud800`), so the text stays XML and a
 *   reader still sees one was there. The one change to a text this writer makes.
 * - **no indentation**, which adds nothing a model needs: an element with children has each child on a line of
 *   its own; an element's own words come straight after its opening tag.
 * - an attribute with no value (null, undefined or "") is not written.
 *
 * Below the writer, helpers for text that is escaped by hand (`xmlText`, `xmlAttr`) and read back (`xmlUnescape`,
 * `xmlUnescapeAll`).
 */

/** An element's attributes, in order; one with no value is not written. */
export type XmlAttrs = readonly (readonly [string, string | null | undefined])[];

/** An element as the writer takes it: its name, attributes, words (as they are, or in CDATA) and children. */
export interface XmlNode {
  readonly tag: string;
  readonly attrs: XmlAttrs;
  /** its own words, before its children; "" none */
  readonly text: string;
  /** the words are verbatim (a result, a message, a file's text): written in CDATA */
  readonly cdata: boolean;
  readonly children: readonly XmlNode[];
  /** written with its opening and closing tags, each on a line of its own, even with no children (a view's wrapper) */
  readonly wrapper?: boolean;
}

/** An element. */
export const xmlEl = (
  tag: string,
  attrs: XmlAttrs = [],
  text = "",
  children: readonly XmlNode[] = [],
  cdata = false,
): XmlNode => ({ tag, attrs, text, cdata, children });

/** A view's wrapper: its opening and closing tags each on a line of its own, whatever it holds. */
export const xmlWrapper = (tag: string, attrs: XmlAttrs, children: readonly XmlNode[]): XmlNode => ({
  ...xmlEl(tag, attrs, "", children),
  wrapper: true,
});

/** The writer was handed what XML cannot be: a name that is not an XML name, an attribute twice. */
class XmlError extends Error {}

/** The name start ranges of the standard's `NameStartChar`, less `:`, as code points. */
const NAME_START: readonly (readonly [number, number])[] = [
  [0x41, 0x5a],
  [0x5f, 0x5f],
  [0x61, 0x7a],
  [0xc0, 0xd6],
  [0xd8, 0xf6],
  [0xf8, 0x2ff],
  [0x370, 0x37d],
  [0x37f, 0x1fff],
  [0x200c, 0x200d],
  [0x2070, 0x218f],
  [0x2c00, 0x2fef],
  [0x3001, 0xd7ff],
  [0xf900, 0xfdcf],
  [0xfdf0, 0xfffd],
  [0x10000, 0xeffff],
];
/** What a name may hold after its first character (`NameChar`, less `:`). */
const NAME_MORE: readonly (readonly [number, number])[] = [
  ...NAME_START,
  [0x2d, 0x2e],
  [0x30, 0x39],
  [0xb7, 0xb7],
  [0x300, 0x36f],
  [0x203f, 0x2040],
];
const within = (code: number, ranges: readonly (readonly [number, number])[]): boolean =>
  ranges.some(([from, to]) => code >= from && code <= to);

/** An XML name with no colon (the standard's `Name` production, less `:`). */
function nameOk(name: string): boolean {
  const codes = [...name].map((ch) => ch.codePointAt(0) ?? 0);
  const [first, ...rest] = codes;
  return first !== undefined && within(first, NAME_START) && rest.every((code) => within(code, NAME_MORE));
}

/** Whether a name may be written as an element's or an attribute's. */
const isXmlName = (name: string): boolean => nameOk(name);

function checkName(name: string, what: string): void {
  if (!isXmlName(name)) {
    throw new XmlError(`not an XML name for ${what}: ${JSON.stringify(name)}`);
  }
}

/** A character XML 1.0 cannot hold, even as a reference, written out as its code; everything else as it is. */
function cleaned(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += text[i] ?? "";
        out += text[i + 1] ?? "";
        i += 1;
        continue;
      }
      out += `\\u${code.toString(16)}`; // a lone high surrogate
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      out += `\\u${code.toString(16)}`; // a lone low surrogate
      continue;
    }
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      out += `\\x${code.toString(16).padStart(2, "0")}`;
      continue;
    }
    if (code === 0xfffe || code === 0xffff) {
      out += `\\u${code.toString(16)}`;
      continue;
    }
    out += text[i] ?? "";
  }
  return out;
}

/** Words for inside an element, escaped. */
const escapedText = (text: string): string =>
  cleaned(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\r", "&#13;");

/** Words for inside an attribute's double quotes, escaped. */
const escapedAttr = (text: string): string =>
  escapedText(text).replaceAll('"', "&quot;").replaceAll("\n", "&#10;").replaceAll("\t", "&#9;");

/** Words in CDATA: `]]>` split across two sections, a carriage return between two as a reference. */
function cdataOf(text: string): string {
  return cleaned(text)
    .split("\r")
    .map((part) => (part === "" ? "" : `<![CDATA[${part.replaceAll("]]>", "]]]]><![CDATA[>")}]]>`))
    .join("&#13;");
}

function attrsOf(node: XmlNode): string {
  const seen = new Set<string>();
  let out = "";
  for (const [name, value] of node.attrs) {
    checkName(name, `an attribute of <${node.tag}>`);
    if (seen.has(name)) {
      throw new XmlError(`the attribute ${name} given twice on <${node.tag}>`);
    }
    seen.add(name);
    if (value === null || value === undefined || value === "") {
      continue;
    }
    out += ` ${name}="${escapedAttr(value)}"`;
  }
  return out;
}

function lines(node: XmlNode): string[] {
  checkName(node.tag, "an element");
  const open = `<${node.tag}${attrsOf(node)}`;
  // (an element's words are written as they came: a file, a message or a tool's output reads as itself)
  const words = node.text === "" ? "" : node.cdata ? cdataOf(node.text) : cleaned(node.text);
  if (node.children.length === 0 && node.wrapper !== true) {
    return words === "" ? [`${open}/>`] : [`${open}>${words}</${node.tag}>`];
  }
  return [`${open}>${words}`, ...node.children.flatMap(lines), `</${node.tag}>`];
}

/** Elements written as XML, one after another, each child on a line of its own; no line break after the last. */
export function xmlOf(nodes: XmlNode | readonly XmlNode[]): string {
  const all: readonly XmlNode[] = "tag" in nodes ? [nodes] : nodes;
  return all.flatMap(lines).join("\n");
}

// -- escaping by hand ------------------------------------------------------------------------------------------------

/**
 * Text set inside XML-shaped data, escaped so that nothing in it reads as a tag and passes for the harness's own markup:
 * `&`, `<` and `>` inside an element; those and `"` inside an attribute's quotes. `xmlUnescape` reads either back.
 */

/** Text for inside an element: `&`, `<` and `>` escaped. */
export function xmlText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** Text for inside an attribute's double quotes: as `xmlText`, and `"` too. */
export function xmlAttr(text: string): string {
  return xmlText(text).replaceAll('"', "&quot;");
}

/** Escaped text read back: the five named escapes (`&amp;` last, so an escaped escape stays one). */
export function xmlUnescape(text: string): string {
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

/**
 * Every text in a value read back once (`xmlUnescape`): through arrays and plain objects, keys left as they are;
 * anything else as it is. For what a model copied out of escaped text, such as a tool call's arguments.
 */
export function xmlUnescapeAll<T>(value: T): T {
  return unescapeEvery(value) as T; // cast: the same shape as given, only its strings read back
}

function unescapeEvery(value: unknown): unknown {
  if (typeof value === "string") {
    return xmlUnescape(value);
  }
  if (Array.isArray(value)) {
    return value.map(unescapeEvery);
  }
  if (value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, unescapeEvery(one)]));
  }
  return value;
}
