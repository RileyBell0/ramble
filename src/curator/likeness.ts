/**
 * The arithmetic of a smell: how like the thinker's state each stored reading is. It is all a scoring thread does
 * (`crowd-scorer.ts`), so it stands apart from what reads the store (`roots.ts`).
 *
 * The readings' vectors lie end to end in one array. Each reading's likeness is worked out by itself, one sum from its
 * first number to its last, so whichever thread does a reading, and in whatever order the readings are done, each
 * comes to the same number.
 */

/**
 * The cosine of `ask` and the reading that starts at `at` in `vectors`, with the mean taken off the reading (`ask` has
 * it off already). `aa` and `bb`: the two sizes squared, `ask`'s and the reading's with the mean off (`sizeOffAt`).
 * Every reading goes through here for every state, so it is one plain loop.
 */
export function likenessAt(
  ask: Float64Array,
  aa: number,
  vectors: Float32Array,
  at: number,
  bb: number,
  mean: Float64Array,
): number {
  let dot = 0;
  for (let i = 0; i < ask.length; i++) {
    dot += (ask[i] ?? 0) * ((vectors[at + i] ?? 0) - (mean[i] ?? 0));
  }
  return aa > 0 && bb > 0 ? dot / Math.sqrt(aa * bb) : 0;
}

/** The size squared of the reading that starts at `at`, with the mean taken off it. */
export function sizeOffAt(vectors: Float32Array, at: number, mean: Float64Array): number {
  let bb = 0;
  for (let i = 0; i < mean.length; i++) {
    const b = (vectors[at + i] ?? 0) - (mean[i] ?? 0);
    bb += b * b;
  }
  return bb;
}

/** A state with the mean taken off it, written into `ask`; what comes back is its size squared. */
export function askInto(ask: Float64Array, now: Float32Array, mean: Float64Array): number {
  let aa = 0;
  for (let i = 0; i < mean.length; i++) {
    const a = (now[i] ?? 0) - (mean[i] ?? 0);
    ask[i] = a;
    aa += a * a;
  }
  return aa;
}

/** The likeness of each reading from `from` up to `to`, written into `near` at `nearAt` and on. */
export function likenessesInto(
  near: Float64Array,
  nearAt: number,
  ask: Float64Array,
  aa: number,
  vectors: Float32Array,
  sizes: Float64Array,
  mean: Float64Array,
  from: number,
  to: number,
): void {
  const length = mean.length;
  for (let r = from; r < to; r++) {
    near[nearAt + r] = likenessAt(ask, aa, vectors, r * length, sizes[r] ?? 0, mean);
  }
}
