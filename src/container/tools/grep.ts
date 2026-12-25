/** `grep`: the lines a pattern matches, by file, as opencode v2.4.3's. */

import { basename, dirname, join } from "node:path";
import { type Answer, type Args, given, numberOr, OUTPUT_BYTES, Refused } from "./call.ts";
import { Paths, type Place, statOf } from "./paths.ts";
import {
  globRefused,
  normalized,
  ripgrep,
  SEARCH_LIMIT,
  SEARCH_TIMEOUT_MS,
  searchTimedOut,
  truncatedNote,
} from "./ripgrep.ts";
import { head, tail } from "./text.ts";

const MATCH_CHARS = 2000;
const SUBMATCHES = 100;

export async function grep(args: Args, place: Place): Promise<Answer> {
  const pattern = String(args["pattern"]);
  // (in opencode's words; to ripgrep an empty pattern matches every line)
  if (pattern === "") {
    throw new Refused("Pattern must not be empty");
  }
  const paths = new Paths(place);
  const target = paths.of(args["path"]);
  const found = statOf(target);
  if (found === undefined) {
    throw new Refused(`Search path does not exist: ${given(args["path"]) ? String(args["path"]) : "."}`);
  }
  const cwd = found.isDirectory() ? target : dirname(target);
  const limit = numberOr(args["limit"], SEARCH_LIMIT);
  const ran = await ripgrep(
    [
      "--no-config",
      "--json",
      "--hidden",
      "--no-messages",
      ...(args["literal"] === true ? ["--fixed-strings"] : []),
      ...(args["caseSensitive"] === false ? ["--ignore-case"] : []),
      ...(given(args["include"]) ? [`--glob=${String(args["include"])}`] : []),
      "--glob=!**/.git/**",
      "--",
      pattern,
      found.isDirectory() ? "." : basename(target),
    ],
    cwd,
    limit + 1,
    matchOf,
    SEARCH_TIMEOUT_MS,
  );
  if (ran === "timed out") {
    throw new Refused(searchTimedOut);
  }
  if (ran.rows.length <= limit) {
    const glob = globRefused(ran);
    if (glob !== undefined) {
      throw new Refused(`Invalid glob in include ${glob}`);
    }
    if (ran.code === 2 && (ran.stderr.includes("regex parse error") || ran.stderr.includes("error parsing regex"))) {
      throw new Refused(`Invalid regex pattern: ${ran.stderr.trim()}`);
    }
    if (ran.code !== 0 && ran.code !== 1 && ran.code !== 2) {
      throw new Refused(`Unable to grep for ${pattern}`);
    }
  }
  const matches = ran.code === 1 ? [] : ran.rows.slice(0, limit);
  return { text: grepSaid(matches, ran.rows.length > limit, paths, cwd) };
}

/**
 * Matches as opencode's grep shows them: by file, each line after `  L<n>| ` (a long line's note before the `|`), whole
 * matches up to 50 KB with room for the note that the results are truncated. A line keeps the line end rg gave it, as
 * opencode's does.
 */
function grepSaid(matches: readonly Match[], truncated: boolean, paths: Paths, cwd: string): string {
  const lines = matches.length === 0 ? ["No matches found"] : [`Found ${matches.length} matches`];
  const budget = OUTPUT_BYTES - Buffer.byteLength(`\n\n${truncatedNote(matches.length)}`);
  let bytes = Buffer.byteLength(lines[0] ?? "");
  let current = "";
  let shown = 0;
  for (const match of matches) {
    const path = paths.found(join(cwd, match.path));
    const note =
      match.count < 2 || match.text.length <= MATCH_CHARS
        ? ""
        : ` (${match.count < SUBMATCHES ? match.count : `${match.count}+`} matches, showing the first)`;
    const next = current === path ? [] : [...(current ? [""] : []), `${path}:`];
    next.push(`  L${match.line}${note}| ${match.text}`);
    const size = next.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0);
    if (bytes + size > budget) {
      break;
    }
    bytes += size;
    lines.push(...next);
    current = path;
    shown++;
  }
  if (truncated || shown < matches.length) {
    lines.push("", truncatedNote(shown));
  }
  return lines.join("\n");
}

type Match = Readonly<{ path: string; line: number; text: string; count: number }>;

/** One line of rg's `--json`: a match, or undefined for anything else. */
function matchOf(line: string): Match | undefined {
  const json = JSON.parse(line) as { type?: string; data?: unknown }; // cast: rg's JSON, read only as far as below
  if (json.type !== "match") {
    return undefined;
  }
  type Data = { path: RawData; lines: RawData; line_number: number; submatches: { start: number }[] };
  const data = json.data as Data; // cast: a match's data, as rg writes it
  return {
    path: normalized(rawText(data.path)),
    line: data.line_number,
    text: preview(data.lines, data.submatches[0]?.start),
    count: Math.min(data.submatches.length, SUBMATCHES),
  };
}

/** rg's text of a line, a path or a match: as it came, or its bytes decoded where they are not UTF-8. */
type RawData = { text: string } | { bytes: string };
const rawText = (data: RawData): string =>
  "text" in data ? data.text : Buffer.from(data.bytes, "base64").toString("utf8");

/** A matching line as grep shows it (rg gives the match's start in bytes). */
function preview(data: RawData, match = 0): string {
  if ("text" in data) {
    return data.text.length <= MATCH_CHARS
      ? data.text
      : around(
          data.text,
          Buffer.byteLength(data.text) === data.text.length
            ? match
            : new TextEncoder().encodeInto(data.text, new Uint8Array(match)).read,
        );
  }
  const bytes = Buffer.from(data.bytes, "base64");
  const text = bytes.toString("utf8");
  return text.length <= MATCH_CHARS ? text : around(text, bytes.subarray(0, match).toString("utf8").length);
}

/** A long line shown as the 2,000 characters around its first match, `...` where cut. */
function around(text: string, at: number): string {
  const start = Math.max(0, Math.min(at - MATCH_CHARS / 2, text.length - MATCH_CHARS));
  const rest = tail(text, text.length - start);
  return (start > 0 ? "..." : "") + head(rest, MATCH_CHARS) + (rest.length > MATCH_CHARS ? "..." : "");
}
