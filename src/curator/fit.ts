/**
 * The fit: how much of each ranked memory a view shows, so that all of it together comes to the size asked.
 *
 * The memories stand in a line, best first, and detail falls away along it: the first are whole, the next come by their
 * summaries, the next by their gists, and the rest are left out. The first are always whole (`KEPT_WHOLE` of the
 * size). Among the others the fall starts as far down the line as there is room for; where there is no room even with
 * it starting right after those kept whole, it is made steeper, so that fewer are shown and there are still some at
 * every level.
 *
 * Last of all, with `oneWhole`: where nothing came out whole, it is done again with one memory whole no matter what,
 * the best that fits, or where none does the best. An area asks for none: those it starts from are.
 *
 * What an arrangement comes to is the caller's to say (`sent`): a view adds up each memory's own size at its level,
 * and an area measures its memories drawn together.
 */

export type Level = "whole" | "summary" | "gist";

/** A memory in the line, and how much of it is shown (null: left out). */
export type Placed = Readonly<{ id: string; level: Level | null }>;

/** The share of the size the first memories fill whole, whatever else is shown. */
const KEPT_WHOLE = 0.6;

/** How the fall is shared out, of its whole length: a third by summary, then about a fifth by gist, then out. */
const BY_SUMMARY = 0.33;
const BY_GIST = 0.22;

type Sizes = Readonly<{
  /** what these memories come to at these levels */
  sent: (placed: readonly Placed[]) => number;
  /** what one memory comes to whole, by itself */
  whole: (id: string) => number;
  hasGist: (id: string) => boolean;
}>;

/** `ranked`: the memories that may be shown, the best first. */
export function fit(
  ranked: readonly string[],
  size: number,
  o: Sizes & Readonly<{ oneWhole: boolean }>,
): readonly Placed[] {
  const placed = fitted(ranked, size, o, null);
  const always = ranked.find((id) => o.whole(id) <= size) ?? ranked[0];
  if (!o.oneWhole || always === undefined || placed.some((one) => one.level === "whole")) {
    return placed;
  }
  return fitted([always, ...ranked.filter((id) => id !== always)], size, o, always);
}

/** `always`: the first in the line, where it alone is kept whole, whatever its size (null: the first are, as many as fit
 * their share). */
function fitted(
  line: readonly string[],
  size: number,
  { sent, whole, hasGist }: Sizes,
  always: string | null,
): Placed[] {
  // (a memory too big for the whole size by itself is shown by its summary)
  const tooBig = new Set(line.filter((id) => id !== always && whole(id) > size));
  const at = (id: string, level: Level | null): Placed => ({
    id,
    level: level === "whole" && tooBig.has(id) ? "summary" : level === "gist" && !hasGist(id) ? null : level,
  });

  // the first, whole
  let kept = 0;
  let taken = 0;
  for (const id of line) {
    taken += tooBig.has(id) ? 0 : whole(id);
    if (always === null ? taken > size * KEPT_WHOLE : id !== always) {
      break;
    }
    kept += 1;
  }

  // the rest: whole down to where the fall starts, then falling over `length` places
  const falling = (start: number, length: number): Placed[] =>
    line.map((id, i) => {
      const into = i + 1 - start;
      return at(
        id,
        into <= 0
          ? "whole"
          : into <= length * BY_SUMMARY
            ? "summary"
            : into <= length * (BY_SUMMARY + BY_GIST)
              ? "gist"
              : null,
      );
    });
  const fits = (placed: readonly Placed[]): boolean => sent(placed) <= size;
  const rest = line.length - kept;
  if (fits(falling(kept, rest))) {
    return falling(kept + mostThatFit(rest, (n) => fits(falling(kept + n, rest))), rest);
  }
  return falling(
    kept,
    mostThatFit(rest, (length) => fits(falling(kept, length))),
  );
}

/** The largest number up to `most` that fits, where each number that fits has every smaller one fitting too. */
function mostThatFit(most: number, fits: (n: number) => boolean): number {
  let low = 0;
  let high = most;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(middle)) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low;
}
