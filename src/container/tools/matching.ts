/** Where the string an `edit` names is in a file, and the hint where it is not there (opencode v2.4.3's). */

const HINT_LINES = 12;
const HINT_LINE_CHARS = 200;

/** opencode's typographic variants, each one character for one, so a place found folded is the same place. */
const folded = (value: string): string =>
  value
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g, " ");

type Span = Readonly<{ start: number; end: number }>;

export function occurrences(content: string, search: string): Span[] {
  const found: Span[] = [];
  for (let k = content.indexOf(search); k !== -1; k = content.indexOf(search, k + search.length)) {
    found.push({ start: k, end: k + search.length });
  }
  return found;
}

/**
 * Matching on the LF view read shows (exact, then typographic variants, then each line's trailing whitespace), its
 * places mapped back to the file, so CRLF and mixed line endings neither block a match nor leak into what is untouched.
 */
export function matchView(source: string, oldString: string, newString: string) {
  const view = source.replaceAll("\r\n", "\n");
  const removed = [...source.matchAll(/\r\n/g)].map((match, index) => match.index - index);
  const fileEnding = lineEnding(source, "\n");
  const search = oldString.replaceAll("\r\n", "\n");
  const replacement = newString.replaceAll("\r\n", "\n");
  const exact = occurrences(view, search);
  const typographic = exact.length > 0 ? [] : occurrences(folded(view), folded(search));
  const trailing = exact.length > 0 || typographic.length > 0 ? [] : lineOccurrences(view, search);
  return {
    matches: (exact.length > 0 ? exact : typographic.length > 0 ? typographic : trailing).map((match) => ({
      start: match.start + countBefore(removed, match.start),
      end: match.end + countBefore(removed, match.end),
    })),
    replace: (match: Span) => {
      const region = source.slice(match.start, match.end);
      return withRegionEndings(region, replacement, lineEnding(region, fileEnding));
    },
  };
}

/** Where `search` matches whole lines of `content`, each compared folded and without its trailing whitespace. */
function lineOccurrences(content: string, search: string): Span[] {
  const trailingNewline = search.endsWith("\n");
  const expected = search.split("\n");
  if (trailingNewline) {
    expected.pop();
  }
  const lines = [...content.matchAll(/[^\n]*(?:\n|$)/g)]
    .filter((match) => match[0] !== "")
    .map((match) => {
      const newline = match[0].endsWith("\n");
      const text = newline ? match[0].slice(0, -1) : match[0];
      return {
        start: match.index,
        end: match.index + match[0].length,
        text,
        contentEnd: match.index + text.length - (text.endsWith("\r") ? 1 : 0),
        newline,
      };
    });
  const candidates = lines.flatMap((line, index) => {
    const actual = lines.slice(index, index + expected.length);
    if (actual.length !== expected.length) {
      return [];
    }
    if (!actual.every((item, k) => folded(item.text.trimEnd()) === folded((expected[k] ?? "").trimEnd()))) {
      return [];
    }
    const last = actual.at(-1);
    if (last === undefined || (trailingNewline && !last.newline)) {
      return [];
    }
    return [{ start: line.start, end: trailingNewline ? last.end : last.contentEnd }];
  });
  return candidates.reduce<Span[]>((kept, one) => {
    if (!kept.some((match) => match.end > one.start && match.start < one.end)) {
      kept.push(one);
    }
    return kept;
  }, []);
}

/** The line ending most of `text` uses, or `fallback` where neither leads. */
function lineEnding(text: string, fallback: string): string {
  const crlf = text.split("\r\n").length - 1;
  const lf = text.split("\n").length - 1 - crlf;
  return crlf === lf ? fallback : crlf > lf ? "\r\n" : "\n";
}

/**
 * The replacement's lines joined with the line endings of the region they replace: a line kept or changed in place
 * keeps its own; only lines beyond those take `fallback`.
 */
function withRegionEndings(region: string, replacement: string, fallback: string): string {
  const before = region.split(/\r?\n/);
  const endings = [...region.matchAll(/\r?\n/g)].map((match) => match[0]);
  const after = replacement.split("\n");
  const key = (line: string) => folded(line.trimEnd());
  const source = alignLines(before.map(key), after.map(key));
  return after
    .map((line, index) => {
      const kept = source[index];
      return index === after.length - 1 ? line : line + ((kept === undefined ? undefined : endings[kept]) ?? fallback);
    })
    .join("");
}

/** For each line of `after`, the line of `before` it keeps (their longest common run) or takes the place of. */
function alignLines(before: readonly string[], after: readonly string[]): (number | undefined)[] {
  const width = after.length + 1;
  const table = new Uint32Array((before.length + 1) * width);
  const cell = (i: number, j: number) => table[i * width + j] ?? 0;
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      table[i * width + j] = before[i] === after[j] ? cell(i + 1, j + 1) + 1 : Math.max(cell(i + 1, j), cell(i, j + 1));
    }
  }
  const result: (number | undefined)[] = [];
  let gap = { before: [] as number[], after: [] as number[] }; // cast: empty lists of line places
  const flush = () => {
    gap.after.forEach((j, k) => {
      result[j] = gap.before[k];
    });
    gap = { before: [], after: [] };
  };
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      flush();
      result[j++] = i++;
      continue;
    }
    if (cell(i + 1, j) >= cell(i, j + 1)) {
      gap.before.push(i++);
    } else {
      gap.after.push(j++);
    }
  }
  while (i < before.length) {
    gap.before.push(i++);
  }
  while (j < after.length) {
    gap.after.push(j++);
  }
  flush();
  return result;
}

/** How many of the sorted `positions` come before `offset`. */
function countBefore(positions: readonly number[], offset: number): number {
  let low = 0;
  let high = positions.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((positions[middle] ?? 0) < offset) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/**
 * opencode's hint for an oldString not found: that newString is already there, or the lines closest to oldString
 * (their whitespace ignored, at least half agreeing on where it starts), numbered as read numbers them.
 */
export function missHint(source: string, oldString: string, newString: string): string | undefined {
  const view = source.replaceAll("\r\n", "\n");
  const replacement = newString.replaceAll("\r\n", "\n");
  if (replacement.trim().length >= 20 && folded(view).includes(folded(replacement))) {
    return "newString is already in the file, so this edit may already be applied.";
  }
  const key = (line: string) => folded(line).replace(/\s+/g, " ").trim();
  const distinct = (line: string) => /[\p{L}\p{N}]/u.test(line);
  const lines = view.split("\n");
  const search = oldString.replaceAll("\r\n", "\n").split("\n");
  const positions = new Map<string, number[]>();
  lines.forEach((line, index) => {
    const value = key(line);
    if (distinct(value)) {
      positions.set(value, [...(positions.get(value) ?? []), index]);
    }
  });
  const votes = new Map<number, number>();
  const wanted = search.filter((line, offset) => {
    const value = key(line);
    if (!distinct(value)) {
      return false;
    }
    for (const index of positions.get(value) ?? []) {
      votes.set(index - offset, (votes.get(index - offset) ?? 0) + 1);
    }
    return true;
  }).length;
  const [start, count] = [...votes].reduce((best, vote) => (vote[1] > best[1] ? vote : best), [0, 0]);
  if (count === 0 || count * 2 < wanted) {
    return undefined;
  }
  const matched = search.flatMap((line, offset) => {
    const value = key(line);
    const index = start + offset;
    return value !== "" && index >= 0 && index < lines.length && key(lines[index] ?? "") === value ? [index] : [];
  });
  const from = matched[0] ?? 0;
  const to = Math.min((matched.at(-1) ?? 0) + 1, from + HINT_LINES);
  return [
    "The closest lines in the file:",
    ...lines
      .slice(from, to)
      .map(
        (line, index) =>
          `L${from + index + 1}| ${line.length > HINT_LINE_CHARS ? `${line.slice(0, HINT_LINE_CHARS)}…` : line}`,
      ),
  ].join("\n");
}
