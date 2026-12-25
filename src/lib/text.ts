/** Strings in order, for `toSorted`: by UTF-16 code unit, as `<` compares them. */
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

/**
 * The start of a text as a notification shows it: each run of line breaks one space and the ends trimmed,
 * then its first `most` characters, any space they end on trimmed, followed by "…" where there is more, or the whole
 * where it fits. A character is what a reader sees as one (a grapheme), so a surrogate pair or a combining sequence is
 * never split. With whether it cut the text short (`partial`: the "…" is the cut's, not the text's own).
 */
export function textStartOf(text: string, most: number): { readonly text: string; readonly partial: boolean } {
  const flat = text.replace(/(?:\r?\n)+/g, " ").trim();
  const parts = [...graphemes.segment(flat)].map((one) => one.segment);
  // (no space left before the ellipsis where the cut falls just after one)
  return parts.length <= most
    ? { text: flat, partial: false }
    : { text: `${parts.slice(0, most).join("").trimEnd()}…`, partial: true };
}
