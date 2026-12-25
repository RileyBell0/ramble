/** The cosine of two vectors (0 when either is all zeros). */
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += (a[i] ?? 0) * (b[i] ?? 0);
    aa += (a[i] ?? 0) ** 2;
    bb += (b[i] ?? 0) ** 2;
  }
  return aa > 0 && bb > 0 ? dot / Math.sqrt(aa * bb) : 0;
}

/** A vector as the store keeps it in `embeddings.vector`: little-endian float32. */
export function packVector(v: readonly number[]): Uint8Array {
  return new Uint8Array(Float32Array.from(v).buffer);
}

/** Vectors averaged, each weighed by its tokens (all alike where none has any), as they came: how a part's state
 * readings make its one reading (learning's, and a merge's of two regions' readings). */
export function averageByTokens(pieces: readonly Readonly<{ vector: ArrayLike<number>; tokens: number }>[]): number[] {
  const total = pieces.reduce((n, one) => n + one.tokens, 0);
  const sum = new Array<number>(pieces[0]?.vector.length ?? 0).fill(0);
  for (const piece of pieces) {
    const weight = total > 0 ? piece.tokens / total : 1 / pieces.length;
    for (let i = 0; i < sum.length; i++) {
      sum[i] = (sum[i] ?? 0) + (piece.vector[i] ?? 0) * weight;
    }
  }
  return sum;
}

/** A vector made unit length (one of all zeros stays as it is), in single precision. */
function unitOf(vector: ArrayLike<number>): Float32Array {
  const out = Float32Array.from(vector);
  let squares = 0;
  for (const value of out) {
    squares += value * value;
  }
  const length = Math.sqrt(squares);
  if (length > 0) {
    for (let i = 0; i < out.length; i++) {
      out[i] = (out[i] ?? 0) / length;
    }
  }
  return out;
}

/** An embedder that takes one text whole: its vector and the tokens it read, or null when the text is over its window. */
interface TakesWhole {
  embedWhole(text: string, stop: AbortSignal): Promise<{ vector: number[]; tokens: number } | null>;
}

/** The first piece size, in characters, and the smallest. */
const FIRST_PIECE = 100_000;
const SMALLEST_PIECE = 2_000;

/**
 * One long text's vector: embedded whole where it fits the window, else cut from its start into pieces of one size (the
 * largest of 100,000 characters and each 0.7 of the last, down to 2,000, at which every piece fits) and the pieces'
 * vectors averaged by their tokens, made unit length. Throws where no piece of the smallest size fits.
 */
export async function embedWholeOrInPieces(
  embedder: TakesWhole,
  text: string,
  stop: AbortSignal,
): Promise<{ vector: Float32Array; tokens: number; pieces: number; calls: number }> {
  let calls = 1;
  const whole = await embedder.embedWhole(text, stop);
  if (whole !== null) {
    return { vector: unitOf(whole.vector), tokens: whole.tokens, pieces: 1, calls };
  }
  for (let size = FIRST_PIECE; size >= SMALLEST_PIECE; size = Math.floor(size * 0.7)) {
    const pieces: { vector: Float32Array; tokens: number }[] = [];
    let fits = true;
    for (let start = 0; start < text.length; start += size) {
      calls += 1;
      const embedded = await embedder.embedWhole(text.slice(start, start + size), stop);
      if (embedded === null) {
        fits = false;
        break;
      }
      pieces.push({ vector: unitOf(embedded.vector), tokens: embedded.tokens });
    }
    if (fits) {
      const sum = new Float32Array(pieces[0]?.vector.length ?? 0);
      for (const piece of pieces) {
        const weight = Math.max(piece.tokens, 1);
        for (let i = 0; i < sum.length; i++) {
          sum[i] = (sum[i] ?? 0) + (piece.vector[i] ?? 0) * weight;
        }
      }
      const tokens = pieces.reduce((n, piece) => n + piece.tokens, 0);
      return { vector: unitOf(sum), tokens, pieces: pieces.length, calls };
    }
  }
  throw new Error(`no piece of ${SMALLEST_PIECE} characters or more fits the embedder's window`);
}
