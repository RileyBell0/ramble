/**
 * Finding in a text the words a model copied from it, for the filing step: white space aside, exactly where they are
 * there; else at the closest window of the text's words, its length within two words of theirs, where that is at least
 * `LIKENESS` alike by characters, since a model's copy is often a little off; else nowhere. Likeness is that of Python's
 * `difflib.SequenceMatcher(None, window, words, autojunk=False).ratio()`: twice the characters of the matching blocks
 * over the characters of both.
 *
 * An exact find starts at a word's start, not inside one. A find may start from a place (`learned` from where `began`
 * was found), falling back to the whole text where it is not found after it. A jotting is found as the whole line or
 * lines of the answer it stands for (`findLines`), never a part of one.
 */

/** How alike a window must be to be taken. */
const LIKENESS = 0.8;

/** Words found in a text: how alike what is there is, and the characters where it begins and just after it. */
export type Found = Readonly<{
  likeness: number;
  start: number;
  end: number;
}>;

/** A letter, digit or underscore: an exact find starts where the character before it is none of these. */
const WORDLY = /[\p{L}\p{N}_]/u;

type Word = Readonly<{ text: string; start: number; end: number }>;

/** White space run together and trimmed. */
const plain = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * A text to find words in.
 *
 * The closest search has to be quick: filing runs it on the run's one thread, and nothing else of the run moves
 * meanwhile. Comparing every window in full takes minutes on a long region, most of it for words that are not there. So:
 *
 * - the text's characters are numbered once, and a window is a stretch of one array, not a string of its own
 * - the characters both have (difflib's `quick_ratio`) are counted as the window slides a word at a time
 * - the windows are compared highest bound first, so the best is met early
 * - each is tried against a nearer bound before the full comparison, the longest common subsequence (the matching blocks
 *   are one, so it is never below the ratio)
 * - the full comparison visits only the places in the asked words of each character, as difflib does
 * - no window is compared twice in one search (`find` from a place, then from the start; `guess` after `find`)
 *
 * None of this changes what is found: the first of the best, in the search's order.
 */
export class Searchable {
  private readonly words: readonly Word[];
  /** the words joined by one space, and where each begins in it */
  private readonly joined: string;
  private readonly at: readonly number[];
  /** the joined words' characters (code points, as `[...text]` gives them) by number, and each word's first and just
   * after its last there */
  private readonly chars: Int32Array;
  private readonly from: Int32Array;
  private readonly to: Int32Array;
  /** each character's number */
  private readonly numbers: ReadonlyMap<string, number>;

  constructor(text: string) {
    this.words = [...text.matchAll(/\S+/g)].map((one) => ({
      text: one[0],
      start: one.index,
      end: one.index + one[0].length,
    }));
    const at: number[] = [];
    let n = 0;
    for (const word of this.words) {
      at.push(n);
      n += word.text.length + 1;
    }
    this.at = at;
    this.joined = this.words.map((word) => word.text).join(" ");
    const numbers = new Map<string, number>();
    const number = (c: string): number => {
      let k = numbers.get(c);
      if (k === undefined) {
        k = numbers.size;
        numbers.set(c, k);
      }
      return k;
    };
    const chars: number[] = [];
    this.from = new Int32Array(this.words.length);
    this.to = new Int32Array(this.words.length);
    for (const [k, word] of this.words.entries()) {
      if (k > 0) {
        chars.push(number(" "));
      }
      this.from[k] = chars.length;
      for (const c of word.text) {
        chars.push(number(c));
      }
      this.to[k] = chars.length;
    }
    this.chars = Int32Array.from(chars);
    this.numbers = numbers;
  }

  /** Where the words are, exactly or closest, from the text's character `from` on, else anywhere; null: nowhere (or
   * nothing asked). */
  find(asked: string, from = 0): Found | null {
    const q = plain(asked);
    if (q === "") {
      return null;
    }
    const first = this.words.findIndex((word) => word.start >= from);
    if (!(from > 0 && first > 0)) {
      return this.exact(q, 0) ?? taken(this.closest(q, 0, this.everyWindow(0)));
    }
    // (from `first` on; else from the start, where the windows from `first` on, none alike enough, are not tried again:
    // the one taken there would be one of them)
    return (
      this.exact(q, first) ??
      taken(this.closest(q, first, this.everyWindow(first))) ??
      this.exact(q, 0) ??
      taken(this.closest(q, 0, this.before(first)))
    );
  }

  /**
   * Where the words are, as `find`; else the most alike window however little alike, as a guess, so that a learning
   * whose quoted words are not there still has a place; null: nothing asked, or no words to look in.
   */
  guess(asked: string, from = 0): Found | null {
    const q = plain(asked);
    if (q === "") {
      return null;
    }
    const first = this.words.findIndex((word) => word.start >= from);
    if (!(from > 0 && first > 0)) {
      const exact = this.exact(q, 0);
      if (exact !== null) {
        return exact;
      }
      return this.closest(q, 0, this.everyWindow(0), 0);
    }
    const exact = this.exact(q, first);
    if (exact !== null) {
      return exact;
    }
    // (the most alike window from `first` on, which `find` takes where alike enough, and is the guess where nothing is)
    const after = this.closest(q, first, this.everyWindow(first), 0);
    return (
      taken(after) ??
      this.exact(q, 0) ??
      taken(this.closest(q, 0, this.before(first))) ??
      after ??
      this.closest(q, 0, this.everyWindow(0), 0)
    );
  }

  /** Where the words are from the text's word `first` on, exactly, at a word's start. */
  private exact(q: string, first: number): Found | null {
    const wordly = WORDLY.test(q[0] ?? "");
    for (
      let exact = this.joined.indexOf(q, this.at[first] ?? 0);
      exact !== -1;
      exact = this.joined.indexOf(q, exact + 1)
    ) {
      if (!wordly || exact === 0 || !WORDLY.test(this.joined[exact - 1] ?? "")) {
        return { likeness: 1, start: this.textAt(exact), end: this.textAt(exact + q.length) };
      }
    }
    return null;
  }

  /** The windows of each size the search from word `first` on tries: from `first` to the last whole one, `first` at
   * least. */
  private everyWindow(first: number): (m: number) => number {
    return (m) => Math.max(first + 1, this.words.length - m + 1);
  }

  /** Those the search from the start tries that begin before word `first`. */
  private before(first: number): (m: number) => number {
    return (m) => Math.min(first, Math.max(1, this.words.length - m + 1));
  }

  /** The text's character for a place in the joined words (just after the character before it). */
  private textAt(place: number): number {
    let k = 0;
    while (k + 1 < this.at.length && (this.at[k + 1] ?? 0) < place) {
      k += 1;
    }
    const word = this.words[k];
    return word === undefined ? 0 : word.start + (place - (this.at[k] ?? 0));
  }

  /** The most alike window of the text's words from word `first` up to word `end(m)` for size m, its length within two
   * of the asked words'; the first of the best (in the order of the sizes, then of the words). */
  private closest(q: string, first: number, end: (m: number) => number, floor = LIKENESS): Found | null {
    const n = q.split(" ").length;
    const sizes = [...new Set([n - 2, n - 1, n, n + 1, n + 2].map((m) => Math.max(1, m)))];
    // (the asked words' characters by the text's numbers; one the text does not have is -1, matching none)
    const b = Int32Array.from([...q], (c) => this.numbers.get(c) ?? -1);
    const inB = new Int32Array(this.numbers.size);
    for (const c of b) {
      if (c >= 0) {
        inB[c] = (inB[c] ?? 0) + 1;
      }
    }
    const inWindow = new Int32Array(this.numbers.size);
    const count = this.words.length;
    // the windows that may be taken (their bound at the floor or over): their first and last words and their bound, in
    // the order the search goes (the sizes, then the words)
    const heads: number[] = [];
    const lasts: number[] = [];
    const bounds: number[] = [];
    for (const m of sizes) {
      // the window's characters, [lo, hi) of `chars`, and how many it has in common with the asked words, counted with
      // repeats (difflib's `quick_ratio`), kept as it slides: its start and end only ever move on
      inWindow.fill(0);
      let lo = 0;
      let hi = 0;
      let both = 0;
      const add = (k: number): void => {
        const c = this.chars[k] ?? 0;
        inWindow[c] = (inWindow[c] ?? 0) + 1;
        if ((inWindow[c] ?? 0) <= (inB[c] ?? 0)) {
          both += 1;
        }
      };
      const drop = (k: number): void => {
        const c = this.chars[k] ?? 0;
        if ((inWindow[c] ?? 0) <= (inB[c] ?? 0)) {
          both -= 1;
        }
        inWindow[c] = (inWindow[c] ?? 0) - 1;
      };
      for (let i = first; i < end(m); i++) {
        if (i >= count) {
          continue;
        }
        const last = Math.min(i + m, count) - 1;
        const from = this.from[i] ?? 0;
        const to = this.to[last] ?? 0;
        if (hi <= from) {
          for (let k = lo; k < hi; k++) {
            drop(k);
          }
          lo = from;
          hi = from;
        }
        for (; lo < from; lo++) {
          drop(lo);
        }
        for (; hi < to; hi++) {
          add(hi);
        }
        // difflib's `quick_ratio`, never below the ratio: a window whose bound is under the floor cannot be taken, and
        // is passed over without the full comparison
        const quick = (2 * both) / (to - from + b.length);
        if (quick >= floor) {
          heads.push(i);
          lasts.push(last);
          bounds.push(quick);
        }
      }
    }
    // the windows compared most likely first, so the best is met early and few others are compared in full: by their
    // bound, highest first, until a bound is under the best (none after it can reach it). The first of the best in the
    // search's order is the one taken; a window as alike as the best is compared where it
    // comes earlier in that order.
    const order = Array.from(bounds.keys()).toSorted((x, y) => (bounds[y] ?? 0) - (bounds[x] ?? 0));
    const longest = commonSubsequence(b, this.numbers.size);
    const blocks = matcher(b, this.numbers.size);
    let bestAt = -1;
    let most = 0;
    for (const k of order) {
      const quick = bounds[k] ?? 0;
      if (quick < most) {
        break;
      }
      if (quick === most && k > bestAt) {
        continue;
      }
      const a = this.chars.subarray(this.from[heads[k] ?? 0] ?? 0, this.to[lasts[k] ?? 0] ?? 0);
      const total = a.length + b.length;
      // (the longest common subsequence, never below the ratio either: the matching blocks are one)
      const near = (2 * longest(a)) / total;
      if (near < floor || near < most || (near === most && k > bestAt)) {
        continue;
      }
      const likeness = (2 * blocks(a)) / total;
      if (likeness > 0 && (likeness > most || (likeness === most && k < bestAt))) {
        most = likeness;
        bestAt = k;
      }
    }
    const head = this.words[heads[bestAt] ?? -1];
    const tail = this.words[lasts[bestAt] ?? -1];
    if (head === undefined || tail === undefined) {
      return null;
    }
    return { likeness: most, start: head.start, end: tail.end };
  }
}

/** A window taken: where it is at least `LIKENESS` alike. */
const taken = (found: Found | null): Found | null => (found !== null && found.likeness >= LIKENESS ? found : null);

/**
 * The length of the longest common subsequence of a window and the asked words `b`, bit-parallel
 * (Hyyrö's: a bit for each of `b`'s characters, 32 to a word; for each of the window's characters `V = (V + (V & M)) |
 * (V & ~M)`, M its places in `b`; the subsequence's length is the bits of V cleared). `kinds`: how many characters the
 * text numbers.
 */
function commonSubsequence(b: Int32Array, kinds: number): (a: Int32Array) => number {
  const size = Math.ceil(b.length / 32);
  const masks = new Map<number, Uint32Array>();
  for (const [j, c] of b.entries()) {
    if (c < 0 || c >= kinds) {
      continue;
    }
    let mask = masks.get(c);
    if (mask === undefined) {
      mask = new Uint32Array(size);
      masks.set(c, mask);
    }
    mask[j >>> 5] = ((mask[j >>> 5] ?? 0) | (1 << (j & 31))) >>> 0;
  }
  const v = new Uint32Array(size);
  const lastBits = b.length & 31;
  const lastMask = lastBits === 0 ? 0xffffffff : ((1 << lastBits) - 1) >>> 0;
  return (a) => {
    v.fill(0xffffffff);
    for (const c of a) {
      const mask = masks.get(c);
      if (mask === undefined) {
        continue;
      }
      let carry = 0;
      for (let w = 0; w < size; w++) {
        const vw = v[w] ?? 0;
        const u = (vw & (mask[w] ?? 0)) >>> 0;
        const sum = vw + u + carry;
        carry = sum > 0xffffffff ? 1 : 0;
        v[w] = ((sum >>> 0) | (vw & ~(mask[w] ?? 0))) >>> 0;
      }
    }
    let kept = 0;
    for (let w = 0; w < size; w++) {
      let x = (v[w] ?? 0) >>> 0;
      if (w === size - 1) {
        x = (x & lastMask) >>> 0;
      }
      // (the set bits)
      x -= (x >>> 1) & 0x55555555;
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      kept += (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
    }
    return b.length - kept;
  };
}

/**
 * How many characters the matching blocks of a window and the asked words `b` have, for one `b` against many windows, on
 * the text's character numbers. As difflib does it (`b2j`), each row visits only the places in `b` of its character, in order, so the same matches are met in the
 * same order; a row's lengths are told from older ones by the row they were set in, so nothing is cleared between rows.
 */
function matcher(b: Int32Array, kinds: number): (a: Int32Array) => number {
  // each character's places in `b`, in order
  const places: Int32Array[] = [];
  {
    const lists: number[][] = Array.from({ length: kinds }, () => []);
    for (const [j, c] of b.entries()) {
      if (c >= 0 && c < kinds) {
        lists[c]?.push(j);
      }
    }
    for (const list of lists) {
      places.push(Int32Array.from(list));
    }
  }
  const none = new Int32Array(0);
  // two rows of lengths (a match's length ending at b[j - 1], at [j]) and the row each was set in
  const lengths0 = new Int32Array(b.length + 1);
  const lengths1 = new Int32Array(b.length + 1);
  const setIn0 = new Int32Array(b.length + 1);
  const setIn1 = new Int32Array(b.length + 1);
  let row = 1;
  return (a) => {
    let sum = 0;
    const queue: [number, number, number, number][] = [[0, a.length, 0, b.length]];
    for (let one = queue.pop(); one !== undefined; one = queue.pop()) {
      const [alo, ahi, blo, bhi] = one;
      // the longest match within, the earliest in `a` (then in `b`) among the longest (difflib's `find_longest_match`)
      let besti = alo;
      let bestj = blo;
      let size = 0;
      // (a row number no row of this range's before it was set in)
      row += 1;
      for (let i = alo; i < ahi; i++) {
        row += 1;
        const even = (row & 1) === 0;
        const curLengths = even ? lengths0 : lengths1;
        const curSetIn = even ? setIn0 : setIn1;
        const prevLengths = even ? lengths1 : lengths0;
        const prevSetIn = even ? setIn1 : setIn0;
        const at = places[a[i] ?? -1] ?? none;
        // (the first place at `blo` or after)
        let lo = 0;
        let hi = at.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if ((at[mid] ?? 0) < blo) {
            lo = mid + 1;
          } else {
            hi = mid;
          }
        }
        for (let p = lo; p < at.length; p++) {
          const j = at[p] ?? 0;
          if (j >= bhi) {
            break;
          }
          const k = (j > blo && prevSetIn[j] === row - 1 ? (prevLengths[j] ?? 0) : 0) + 1;
          curLengths[j + 1] = k;
          curSetIn[j + 1] = row;
          if (k > size) {
            besti = i - k + 1;
            bestj = j - k + 1;
            size = k;
          }
        }
      }
      if (size === 0) {
        continue;
      }
      sum += size;
      if (alo < besti && blo < bestj) {
        queue.push([alo, besti, blo, bestj]);
      }
      if (besti + size < ahi && bestj + size < bhi) {
        queue.push([besti + size, ahi, bestj + size, bhi]);
      }
    }
    return sum;
  };
}

/** A line as a jotting: its list marker ("- ", "* ", "1. ") aside, the rest as written. */
const jottingOf = (line: string): string => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim();

/** How many lines a jotting found may stand for at most (two or three run together). */
const MOST_LINES = 3;

/**
 * The line or lines of the answer a copied jotting stands for, by index: exactly (white space and list markers aside),
 * one line before lines run together; else the closest at `floor` (`LIKENESS`; 0 for the best guess there is, as
 * `guess` takes one for a learned point), the first of the best; empty: none. Never a part of a line.
 */
export function findLines(lines: readonly string[], asked: string, floor = LIKENESS): readonly number[] {
  const q = plain(jottingOf(asked));
  if (q === "") {
    return [];
  }
  const runs: { lines: number[]; text: string }[] = [];
  for (let size = 1; size <= MOST_LINES; size++) {
    for (let i = 0; i + size <= lines.length; i++) {
      const run = Array.from({ length: size }, (_, k) => i + k);
      runs.push({ lines: run, text: plain(run.map((at) => jottingOf(lines[at] ?? "")).join("\n")) });
    }
  }
  const exact = runs.find((run) => run.text === q);
  if (exact !== undefined) {
    return exact.lines;
  }
  const likeness = likenessTo(q);
  let best: readonly number[] = [];
  let most = 0;
  for (const run of runs) {
    const alike = likeness(run.text);
    if (alike > most) {
      best = run.lines;
      most = alike;
    }
  }
  return most < floor ? [] : best;
}

/** How alike a text is to `q`: twice the characters of their matching blocks over the characters of both. */
function likenessTo(q: string): (text: string) => number {
  const asked = [...q];
  const numbers = new Map([...new Set(asked)].map((c, k) => [c, k]));
  const numbered = (chars: readonly string[]): Int32Array => Int32Array.from(chars, (c) => numbers.get(c) ?? -1);
  const blocks = matcher(numbered(asked), numbers.size);
  return (text) => {
    const chars = numbered([...text]);
    return (2 * blocks(chars)) / (chars.length + asked.length);
  };
}
