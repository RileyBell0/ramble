/**
 * What code works out for itself about a source the thinker met, before any model reads it: what kind of source it is,
 * and for a file its path as the store keeps it. Learning keeps a source's memory under these (`learning/met.ts`), and
 * the first look shows them on the source it reads (`work/first-look/`), so the reading knows what is known already
 * and need not guess. Here, in a shared folder, because both parts use it.
 *
 * Also the rule for the names a first reading gives to identify a source, which are drawn as attributes on the source's
 * memory: a plain word, and none of the names every memory carries for its own use. It is put right at the reading, not
 * tidied as the memory is drawn.
 */

import { xmlUnescape } from "../lib/xml.ts";
import type { Source } from "./tool-run.ts";
import type { Met, Said } from "./work-steps.ts";

/** What kind of source a memory is of, as code works it out and its memory keeps it (`meta.source.kind`). */
export type SourceKind = "file" | "search" | "listing" | "message" | "recall" | "result";

/** The thinker's tools that search. */
const SEARCHES: ReadonlySet<string> = new Set(["grep", "glob"]);

export const isSearch = (name: string): boolean => SEARCHES.has(name);

/** A path as the store keeps it: quotes and backticks round it off, `./` off its start, empty and `.` parts dropped. */
export function normPath(path: string | null | undefined): string {
  const bare = (path ?? "")
    .trim()
    .replace(/^[`"']+|[`"']+$/g, "")
    .replace(/\\/g, "/")
    .replace(/^(?:\.\/)+/, "");
  if (bare === "") {
    return "";
  }
  const root = !bare.startsWith("/") ? "" : bare.startsWith("//") && !bare.startsWith("///") ? "//" : "/";
  const parts = bare.split("/").filter((part) => part !== "" && part !== ".");
  return root + parts.join("/") || ".";
}

/** A source's kind: a file; a message; else by the call that brought it (a `read` that brought no file: a folder's
 * listing). */
export function sourceKindOf(source: Source | Said): SourceKind {
  if (source.kind === "file" || source.kind === "message") {
    return source.kind;
  }
  return source.tool === "list" || source.tool === "read"
    ? "listing"
    : isSearch(source.tool)
      ? "search"
      : source.tool === "recall"
        ? "recall"
        : "result";
}

/** A path's last part: the file's name. */
export const fileName = (path: string): string =>
  path
    .split("/")
    .filter((part) => part !== "")
    .at(-1) ?? "";

/**
 * What a source's memory carries from code before it is read, as names and values, in the order a memory is drawn
 * with them: its kind always, and a file's path and what it is about, its file's name, for the reading to leave or
 * give again. Nothing else is shown for any other kind, since a memory of any other kind draws nothing else from code: a
 * message's, a result's, a listing's, a search's and a recall's are kept under their call or their message's id, which
 * no view draws.
 */
export function knownOf(source: Source | Said): [string, string][] {
  const known: [string, string][] = [["kind", sourceKindOf(source)]];
  if (source.kind === "file") {
    const path = normPath(source.path);
    known.push(["path", path]);
    if (fileName(path) !== "") {
      known.push(["about", fileName(path)]);
    }
  }
  return known;
}

/**
 * The names every memory carries for its own use, which a first reading's names cannot be: `id`, `ref`, `handle` point
 * at a memory in view and are given afresh each time; `shown` says how much of it is given; `day` is when the work it is
 * of was done (kept back, though nothing draws it). Each of the others is drawn by
 * `shared/context/render.ts` (`id` or `handle` on a memory in view, `ref` on a memory's pointer); `kind`, `path`, `name` and `about`, the other names a memory is drawn with, are a reading's to
 * give again (learning's write).
 */
// (`from` is an entry's, what it came from: a memory showing one of its own beside them would be read as that)
const OWN_NAMES: readonly string[] = ["id", "ref", "handle", "shown", "day", "from"];

/** The names a memory's or an entry's ties are drawn under (`TieName` in `shared/context/types.ts`), and the names of
 * their other ends: reserved too, since a reading's name the same as one would be read as a tie. */
const TIE_NAMES: readonly string[] = [
  "changes",
  "changed_by",
  "corrects",
  "corrected_by",
  "settles",
  "settled_by",
  "exception_to",
  "exception_in",
  "differs",
  "continues",
  "continued_by",
  "adds_to",
  "added_to_by",
  "links_to",
  "linked_from",
  "linked_to",
];

export const RESERVED_NAMES: readonly string[] = [...OWN_NAMES, ...TIE_NAMES];

/** A plain word: letters, digits and underscores, starting with a letter (an attribute's name in any view). */
export const PLAIN_WORD = /^[A-Za-z][A-Za-z0-9_]*$/;

const THE_SOURCE = "the source";
const SOURCE = "source";

/**
 * What, beside "the source", names the source itself in a first look's `on`: the values of the call's own arguments
 * (each text value at its top); a message opened by no call or by an `open`, its own id too, as its element gives it.
 * The first look tells by these a line resting on what places nowhere, and learning's write reads the same names.
 */
export function namesOf(met: Pick<Met, "call" | "shown">): string[] {
  const values =
    met.call === undefined
      ? []
      : Object.values(met.call.args).flatMap((v) => (typeof v === "string" && v !== "" ? [v] : []));
  if (met.call === undefined || met.call.name === "open") {
    const id = met.shown === undefined ? undefined : /^<[A-Za-z_]+ id="([^"]*)"/.exec(met.shown)?.[1];
    return id === undefined || id === "" ? values : [...new Set([xmlUnescape(id), ...values])];
  }
  return values;
}

/** Whether an `on` names the source itself: "the source" or "source", or one of its names. */
export function namesTheSource(on: string, names: readonly string[]): boolean {
  const bare = on.trim();
  const lower = bare.toLowerCase();
  return lower === THE_SOURCE || lower === SOURCE || names.includes(bare);
}
