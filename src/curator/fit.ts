/**
 * The fit: how much of each ranked memory a view shows, so that all of it together comes to the size asked.
 *
 * The memories stand in a line, best first, and detail falls away along it: the first are whole, the next come by their
 * summaries, the next by their gists, and the rest are left out. The closest are always whole (`KEPT_WHOLE` of the
 * size). Among the others the fall starts as far down the line as there is room for; where there is no room even with
 * it starting right after those kept whole, it is made steeper, so that fewer are shown and there are still some at
 * every level.
 *
 * Last of all, with `oneWhole`: where nothing came out whole, it is done again with one memory whole: the nearest
 * that fits, or where none does, the nearest whatever its size. An area asks for none: those it starts from are.
 *
 * What is measured is the memories drawn together as they will be sent, so an entry two of them hold is counted once.
 */

import { rankOrder, type Scored } from "./rank.ts";

export type Level = "whole" | "summary" | "gist";

/** A memory in the line, and how much of it is shown (null: left out). */
export type Placed = Readonly<{ id: string; level: Level | null }>;

/** The share of the size the closest memories fill whole, whatever else is shown. */
const KEPT_WHOLE = 0.6;

/** How the fall is shared out, of its whole length: a third by summary, then about a fifth by gist, then out. */
const BY_SUMMARY = 0.33;
const BY_GIST = 0.22;

type Sizes = Readonly<{
  /** what these memories come to, drawn together as they are sent */
  sent: (placed: readonly Placed[]) => number;
  /** what one memory comes to whole, by itself */
  whole: (id: string) => number;
  hasGist: (id: string) => boolean;
}>;

export function fit(scored: readonly Scored[], size: number, o: Sizes & Readonly<{ oneWhole: boolean }>): Placed[] {
  const placed = fitted(scored, size, o, null);
  if (!o.oneWhole || placed.some((one) => one.level === "whole")) {
    return placed;
  }
  const nearest = nearestOf(scored).map((one) => one.row.id);
  return fitted(scored, size, o, nearest.find((id) => o.whole(id) <= size) ?? nearest[0] ?? null);
}

/** The memories that may be shown, the closest first. */
const nearestOf = (scored: readonly Scored[]): Scored[] =>
  rankOrder(scored.filter((one) => !one.row.inRecent)).toSorted((a, b) => b.close - a.close);

/** `always`: the one memory to be whole whatever its size, in place of the closest kept whole (null: none). */
function fitted(
  scored: readonly Scored[],
  size: number,
  { sent, whole, hasGist }: Sizes,
  always: string | null,
): Placed[] {
  const ranked = rankOrder(scored.filter((one) => !one.row.inRecent));
  // (a memory too big for the whole size by itself is shown by its summary)
  const tooBig = new Set(ranked.map((one) => one.row.id).filter((id) => id !== always && whole(id) > size));
  const at = (one: Scored, level: Level | null): Placed => {
    const { id } = one.row;
    return {
      id,
      level: level === "whole" && tooBig.has(id) ? "summary" : level === "gist" && !hasGist(id) ? null : level,
    };
  };

  // the closest, whole
  const closest = nearestOf(scored).toSorted((a, b) => Number(b.row.id === always) - Number(a.row.id === always));
  let kept = 0;
  for (let taken = 0; kept < closest.length; kept += 1) {
    const { id } = (closest[kept] as Scored).row; // cast: within its length
    taken += tooBig.has(id) ? 0 : whole(id);
    if (always === null ? taken > size * KEPT_WHOLE : id !== always) {
      break;
    }
  }
  const isKept = new Set(closest.slice(0, kept));
  const line = [...closest.slice(0, kept), ...ranked.filter((one) => !isKept.has(one))];

  // the rest: whole down to where the fall starts, then falling over `length` places
  const falling = (start: number, length: number): Placed[] =>
    line.map((one, i) => {
      const into = i + 1 - start;
      return at(
        one,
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
