/**
 * The sources a region's work met, and the node each is kept under. A source is kept under a node of the store's own kinds: a file under its file node, by its
 * path; any other call's result under a `search` node of the call as made (`searchCall`); a message under a `search`
 * node of `message <uid>`. Its memory is named by that key (a file's path, the call, `message <uid>`) and says what
 * kind of source it is: a file, a listing, a search, a message, a recall, or any other call's `result`. A recall is
 * kept by what it asked, a discussion as the message it sent (`shared/tools/results.ts`).
 */

import { sortedJson } from "../lib/json.ts";
import type { Source as Held } from "../shared/context/types.ts";
import { normPath, type SourceKind, sourceKindOf } from "../shared/source-is.ts";
import type { Source } from "../shared/tool-run.ts";
import { argumentsOf, holdsMessages } from "../shared/tools/results.ts";
import type { Met } from "../shared/work-steps.ts";
import { memoryOfSource, metAs as refId } from "../store/rules.ts";
import type { Store } from "../store/store.ts";

/** One source met: the name its memory is kept under, its kind, its node. */
export type SourceMet = Readonly<{
  key: string;
  kind: SourceKind;
  node: Readonly<{ kind: "file" | "search"; value: string }>;
}>;

/** A source as learning keeps it: a file by its path; a result by its call (a `read` that brought no file
 * too: a folder's listing); a message by its own id. */
export function sourceMet(source: Source | Met["source"]): SourceMet {
  if (source.kind === "file") {
    const path = normPath(source.path);
    return { key: path, kind: "file", node: { kind: "file", value: path } };
  }
  if (source.kind === "message") {
    const key = `message ${source.id}`;
    return { key, kind: "message", node: { kind: "search", value: key } };
  }
  const key = searchCall(source.tool, source.arguments);
  return { key, kind: sourceKindOf(source), node: { kind: "search", value: key } };
}

/** A call as made, on one line: its tool and arguments, the keys sorted. */
const searchCall = (tool: string, args: Readonly<Record<string, unknown>>): string => `${tool} ${sortedJson(args)}`;

/** The sources each once, in the order first met (a file read in two parts is one source). */
export function eachOnce(sources: readonly SourceMet[]): SourceMet[] {
  return [...new Map(sources.map((one) => [one.key, one])).values()];
}

/** The name the store keeps the memory of a source the thinker holds under (null: it keeps none of it, or it is a
 * message, whose own id the thinker does not know: `messageKeptAs`). */
export function keptAs(source: Held): string | null {
  if (source.is === null || source.is === "message" || holdsMessages(source)) {
    return null;
  }
  return metKeptAs(
    source.is === "file"
      ? { kind: "file", path: source.attrs["path"] ?? "" }
      : { kind: "result", tool: source.attrs["tool"] ?? "", arguments: argumentsOf(source) },
  );
}

/** The same of a message, by its own id. */
export const messageKeptAs = (id: string): string => metKeptAs({ kind: "message", id });

/** The same of a source as the first look and learning name one. */
export function metKeptAs(source: Source | Met["source"]): string {
  const { node } = sourceMet(source);
  return refId(node.kind, node.value);
}

/** Whether the store has a memory of the source kept under this name. */
export const hasMemory = (db: Store, name: string): boolean => memoryOfSource(db, name) !== null;
