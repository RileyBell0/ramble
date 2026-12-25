/** Any value as YAML, coloured, its parts folding: how a call's arguments, a tool's definition or a config is read. */

import { yaml } from "@codemirror/lang-yaml";
import { foldGutter, HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useMemo, useRef } from "react";
import { stringify } from "yaml";
import { Sent } from "./bits.tsx";

const LOOK = [
  EditorView.theme({
    "&": { backgroundColor: "transparent", fontSize: "12px" },
    "&.cm-focused": { outline: "none" },
    ".cm-content": { fontFamily: "var(--font-mono, ui-monospace, monospace)", padding: "0", caretColor: "transparent" },
    ".cm-line": { padding: "0 0 0 2px", lineHeight: "18px" },
    ".cm-gutters": { backgroundColor: "transparent", border: "none", color: "var(--soft)" },
    ".cm-foldPlaceholder": { backgroundColor: "var(--well)", border: "none", color: "var(--soft)", padding: "0 4px" },
  }),
  syntaxHighlighting(
    HighlightStyle.define([
      { tag: [tags.propertyName, tags.definition(tags.propertyName)], color: "var(--accent)" },
      { tag: [tags.string, tags.content], color: "var(--ink)" },
      { tag: [tags.number, tags.bool, tags.null, tags.keyword], color: "var(--warn)" },
      { tag: [tags.punctuation, tags.separator, tags.squareBracket, tags.brace], color: "var(--soft)" },
    ]),
  ),
];

function Yaml({ of }: { of: object }) {
  const holder = useRef<HTMLDivElement>(null);
  // (long lines are left whole, and text of many lines stands as those lines)
  const doc = useMemo(() => stringify(of, { lineWidth: 0, aliasDuplicateObjects: false }).trimEnd(), [of]);
  useEffect(() => {
    if (holder.current === null) {
      return;
    }
    const view = new EditorView({
      parent: holder.current,
      state: EditorState.create({
        doc,
        extensions: [
          yaml(),
          foldGutter(),
          EditorView.lineWrapping,
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          LOOK,
        ],
      }),
    });
    return () => view.destroy();
  }, [doc]);
  return <div ref={holder} className="bg-well/60 max-h-[70vh] overflow-auto rounded-md p-1.5" />;
}

/** Any value: an object or a list as YAML, anything else as its text. */
export function Value({ of }: { of: unknown }) {
  if (typeof of !== "object" || of === null) {
    return <Sent text={String(of)} lines={6} />;
  }
  return Object.keys(of).length === 0 ? <span className="text-soft">none</span> : <Yaml of={of} />;
}

/** A text as it was sent; one that is JSON, as YAML. */
export function Written({ text, lines }: { text: string; lines: number }) {
  const value = useMemo(() => jsonIn(text), [text]);
  return value === null ? <Sent text={text} lines={lines} /> : <Yaml of={value} />;
}
function jsonIn(text: string): object | null {
  if (!/^\s*[{[]/.test(text)) {
    return null;
  }
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && Object.keys(value).length > 0 ? value : null;
  } catch {
    return null;
  }
}
