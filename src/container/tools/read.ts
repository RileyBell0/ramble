/** `read`: a page of a text file, or a folder's entries, as opencode v2.4.3's `read` and its `read-filesystem` give them. */

import { readdirSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { type Answer, type Args, numberGiven, Refused } from "./call.ts";
import { alternateOf, missing } from "./missing.ts";
import { Paths, type Place, statOf } from "./paths.ts";
import { head, readUpTo } from "./text.ts";

const READ_LINES = 2000;
const READ_BYTES = 50 * 1024;
const FIRST_CHUNK = 256 * 1024;
const TAIL_LINES = 100;
const EXCERPT_CHARS = 2000;
/** Enough UTF-8 bytes for an excerpt, a byte order mark and a cut character included. */
const EXCERPT_BYTES = 4 * (EXCERPT_CHARS + 1);

export function read(args: Args, place: Place): Answer {
  const path = String(args["path"]);
  const offset = numberGiven(args["offset"]);
  const limit = numberGiven(args["limit"]);
  if (limit === 0) {
    throw new Refused("Limit must be a positive integer");
  }
  const paths = new Paths(place);
  const target = paths.of(path);
  const found = statOf(target);
  if (found === undefined) {
    // (a name that differs only in typographic look-alikes, the one file in its folder that does: read that one)
    const alternate = alternateOf(target);
    if (alternate === undefined) {
      throw new Refused(missing(path, target, paths));
    }
    return readFile(join(dirname(path), basename(alternate)), alternate, offset, limit, paths);
  }
  if (found.isDirectory()) {
    if (offset !== undefined && offset < 0) {
      throw new Refused(`A negative offset only works for files, and ${paths.resource(target)} is a directory`);
    }
    return { text: unlessUnreadable(path, () => readFolder(path, target, offset, limit)) };
  }
  if (!found.isFile()) {
    // (never opened: reading a pipe would wait for ever)
    throw new Refused(`Path is not a file or directory: ${paths.resource(target)}`);
  }
  return readFile(path, target, offset, limit, paths);
}

/** A page of a text file, as opencode's `read` shows it: `shown`, the path as the answer names it. */
function readFile(
  shown: string,
  target: string,
  offset: number | undefined,
  limit: number | undefined,
  paths: Paths,
): Answer {
  const size = statSync(target).size;
  // (what opencode reads: its first chunk, then on to the size the disk claims, so a `/proc` file stays bounded)
  const data = unlessUnreadable(shown, () => readUpTo(target, Math.max(FIRST_CHUNK, size)));
  const page = textOf(data, size, offset, limit);
  if (page === "binary") {
    throw new Refused(`Cannot read binary file: ${paths.resource(target)}`);
  }
  const start = page.from;
  const pastEnd = offset !== undefined && start < offset;
  const pastSaid = (last: number) =>
    pastEnd ? ` (offset ${offset} is past the end; the file has ${last} ${last === 1 ? "line" : "lines"})` : "";
  const out: string[] = [];
  if (page.oversized !== undefined) {
    const { line, bytes, excerpt } = page.oversized;
    out.push(
      `Read file ${shown}, line ${line}${pastSaid(line)}`,
      `L${line}| [line ${line} is ${sizeSaid(bytes)}; only its first ${EXCERPT_CHARS.toLocaleString("en-US")} characters are shown below]`,
      excerpt,
    );
  } else {
    const last = start + page.lines.length - 1;
    out.push(
      `${page.lines.length === 0 ? `Read file ${shown}, 0 lines` : `Read file ${shown}, lines ${start}-${last}`}${pastSaid(last)}`,
      ...page.lines.map((one, k) => `L${start + k}| ${one}`),
    );
  }
  if (page.next !== undefined) {
    out.push(`[Output truncated. Continue reading with offset: ${page.next}]`);
  }
  return { text: out.join("\n"), file: paths.kept(target) };
}

/** What `reading` gives, or opencode's refusal where the file system refuses it (no permission, say). */
function unlessUnreadable<A>(path: string, reading: () => A): A {
  try {
    return reading();
  } catch {
    throw new Refused(`Unable to read ${path}`);
  }
}

/** A file's size as opencode's read says it. */
const sizeSaid = (bytes: number): string =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;

type Page = Readonly<{
  lines: readonly string[];
  from: number;
  next?: number;
  oversized?: Readonly<{ line: number; bytes: number; excerpt: string }>;
}>;

/**
 * The page opencode's read returns from a file's bytes (`size`, what the disk claims): a small file whole as it is; else
 * from the offset (negative: from the end; past the end: the last lines), up to the limit or 50 KB, each line without
 * its `\r`, a line over 50 KB alone, as its excerpt. "binary" where a NUL comes before the page's end.
 */
function textOf(data: Buffer, size: number, offset: number | undefined, limit: number | undefined): Page | "binary" {
  const first = data.subarray(0, FIRST_CHUNK);
  if (size <= READ_BYTES && offset === undefined && limit === undefined) {
    if (first.includes(0)) {
      return "binary";
    }
    const content = new TextDecoder().decode(first);
    const lines = content.split("\n");
    const count = lines.at(-1) === "" ? lines.length - 1 : lines.length;
    if (count <= READ_LINES && Buffer.byteLength(content) <= READ_BYTES) {
      // (the whole file as it is: a line's `\r` kept, as opencode's)
      return { lines: lines.slice(0, count), from: 1 };
    }
  }
  const ends: { start: number; end: number; lf: boolean }[] = [];
  let begun = 0;
  for (let k = data.indexOf(10); k !== -1; k = data.indexOf(10, k + 1)) {
    ends.push({ start: begun, end: k, lf: true });
    begun = k + 1;
  }
  if (begun < data.length) {
    ends.push({ start: begun, end: data.length, lf: false });
  }
  const total = ends.length;
  const requested = offset || 1;
  const most = Math.min(limit || READ_LINES, READ_LINES);
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  const entries: string[] = [];
  let used = 0;
  let from = requested;
  let tailing = false;
  let consumed = 0;
  let next: number | undefined;
  let oversized: Page["oversized"];
  const collect = (start: number): void => {
    for (let line = start; line <= total; line++) {
      if (!tailing && (entries.length >= most || used >= READ_BYTES)) {
        next = line;
        return;
      }
      const span = ends[line - 1] ?? { start: 0, end: 0, lf: false };
      const bytes = span.end - span.start;
      const tooLarge = bytes > READ_BYTES;
      if (tooLarge && !tailing && entries.length > 0) {
        next = line;
        return;
      }
      let text = decoder.decode(data.subarray(span.start, span.start + (tooLarge ? EXCERPT_BYTES : bytes)));
      if (text.startsWith("\uFEFF") && (span.start === 0 || (!tailing && line === from && FIRST_CHUNK < size))) {
        text = text.slice(1);
      }
      if (tooLarge) {
        oversized = { line, bytes, excerpt: head(text, EXCERPT_CHARS) };
        consumed = span.end + (span.lf ? 1 : 0);
        if (!tailing) {
          if (consumed < size) {
            next = line + 1;
          }
          return;
        }
        // (a tail keeps only the lines after it)
        entries.length = 0;
        used = 0;
        from = line + 1;
        continue;
      }
      if (text.endsWith("\r")) {
        text = text.slice(0, -1);
      }
      const cost = Buffer.byteLength(text) + (entries.length > 0 ? 1 : 0);
      if (!tailing && entries.length > 0 && used + cost > READ_BYTES) {
        next = line;
        return;
      }
      entries.push(text);
      used += cost;
      consumed = span.end + (span.lf ? 1 : 0);
    }
  };
  if (requested > 0 && requested <= total) {
    collect(requested);
  } else {
    tailing = requested > total;
    from = Math.max(1, total + 1 + (tailing ? -Math.min(limit || TAIL_LINES, TAIL_LINES) : requested));
    collect(from);
    if (tailing) {
      while (used > READ_BYTES && entries.length > 1) {
        used -= Buffer.byteLength(entries.shift() ?? "") + 1;
        from++;
      }
      consumed = data.length;
    }
  }
  const nul = data.indexOf(0);
  if (nul !== -1 && nul < consumed) {
    return "binary";
  }
  const alone = entries.length === 0 ? oversized : undefined;
  return {
    lines: entries,
    from: alone?.line ?? from,
    ...(next === undefined ? {} : { next }),
    ...(alone === undefined ? {} : { oversized: alone }),
  };
}

/** A folder's entries from the offset, its folders first (a link to one among them), then where to go on. */
function readFolder(path: string, target: string, offset: number | undefined, limit: number | undefined): string {
  const start = offset || 1;
  const most = Math.min(limit || READ_LINES, READ_LINES);
  const entries = readdirSync(target)
    .flatMap((name) => {
      const kind = statOf(join(target, name));
      return kind?.isDirectory()
        ? [{ name: `${name}/`, folder: true }]
        : kind?.isFile()
          ? [{ name, folder: false }]
          : // (a pipe, a socket, a device or a broken link: not listed, as opencode's)
            [];
    })
    .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name))
    .map((one) => one.name);
  const page = entries.slice(start - 1, start - 1 + most);
  const out = [
    page.length === 0
      ? `Read directory ${path}, 0 entries`
      : `Read directory ${path}, entries ${start}-${start + page.length - 1}`,
    ...page,
  ];
  if (start - 1 + page.length < entries.length) {
    out.push(`[Output truncated. Continue reading with offset: ${start + page.length}]`);
  }
  return out.join("\n");
}
