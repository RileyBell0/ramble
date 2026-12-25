/**
 * What a Claude call costs, by model id: the API's published prices, since its answers give tokens and no cost. A
 * model not here costs null, not known, and never nothing.
 */

/**
 * One model's prices in US dollars a million tokens, up to `tierTokens` of prompt and beyond it. A cache write (kept
 * five minutes, or an hour) and a cache read are each so many times that tier's input price.
 */
interface Price {
  readonly input: number;
  readonly output: number;
  readonly tierTokens: number | null; // a prompt over this many tokens is priced at the second tier (null: one tier)
  readonly inputBeyond: number;
  readonly outputBeyond: number;
  readonly cacheWrite: number;
  readonly cacheWriteHour: number;
  readonly cacheRead: number;
}

/** As the provider publishes them. They change: check them against its pricing page. */
const PRICES: Readonly<Record<string, Price>> = {
  "claude-haiku-5-5": {
    input: 0.1,
    output: 0.5,
    tierTokens: 100_000,
    inputBeyond: 0.5,
    outputBeyond: 2.5,
    cacheWrite: 1.25,
    cacheWriteHour: 2,
    cacheRead: 0.1,
  },
  "claude-sonnet-5-6": {
    input: 2,
    output: 10,
    tierTokens: null,
    inputBeyond: 2,
    outputBeyond: 10,
    cacheWrite: 1.25,
    cacheWriteHour: 2,
    cacheRead: 0.05,
  },
  "claude-sonnet-5-5": {
    input: 2,
    output: 10,
    tierTokens: null,
    inputBeyond: 2,
    outputBeyond: 10,
    cacheWrite: 1.25,
    cacheWriteHour: 2,
    cacheRead: 0.05,
  },
  "claude-opus-5-6": {
    input: 4,
    output: 20,
    tierTokens: null,
    inputBeyond: 4,
    outputBeyond: 20,
    cacheWrite: 1.25,
    cacheWriteHour: 2,
    cacheRead: 0.05,
  },
  "claude-opus-5-5": {
    input: 4,
    output: 20,
    tierTokens: null,
    inputBeyond: 4,
    outputBeyond: 20,
    cacheWrite: 1.25,
    cacheWriteHour: 2,
    cacheRead: 0.05,
  },
  "claude-fable-5-2": {
    input: 8,
    output: 40,
    tierTokens: null,
    inputBeyond: 8,
    outputBeyond: 40,
    cacheWrite: 1.25,
    cacheWriteHour: 2,
    cacheRead: 0.025,
  },
};

/** A model's price. (Its own entry only: a plain lookup of `constructor` would find one.) */
export function priceOf(model: string): Price | undefined {
  return Object.hasOwn(PRICES, model) ? PRICES[model] : undefined;
}

/** A call's usage as the API reports it (the fields the price reads; the others may be missing). */
export interface Usage {
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly cache_creation_input_tokens?: number | null;
  readonly cache_read_input_tokens?: number | null;
  /** the cache writes split by their life, where the reply gives it */
  readonly cache_creation?: {
    readonly ephemeral_5m_input_tokens?: number | null;
    readonly ephemeral_1h_input_tokens?: number | null;
  } | null;
}

/** How long a request's cache marks keep their entries. */
type CacheLife = "5m" | "1h";

/**
 * A call's cache writes as [five-minute, one-hour] tokens, which are priced differently: by the usage's own split
 * where it adds up to its total (a streamed reply's may not), else all at the request's life.
 */
export function cacheWrites(usage: Usage, life: CacheLife | undefined): [number, number] {
  const written = usage.cache_creation_input_tokens ?? 0;
  const five = usage.cache_creation?.ephemeral_5m_input_tokens;
  const hour = usage.cache_creation?.ephemeral_1h_input_tokens;
  if (typeof five === "number" && typeof hour === "number" && five + hour === written) {
    return [five, hour];
  }
  return life === "1h" ? [0, written] : [written, 0];
}

/**
 * The call's cost in dollars; null: a model with no price here. The size of the whole prompt, cached or not, sets the
 * tier, and the whole call is priced at it.
 */
export function costOf(model: string, usage: Usage, life?: CacheLife): number | null {
  const price = priceOf(model);
  if (price === undefined) {
    return null;
  }

  const [five, hour] = cacheWrites(usage, life);
  const read = usage.cache_read_input_tokens ?? 0;
  const prompt = usage.input_tokens + five + hour + read;
  const beyond = price.tierTokens !== null && prompt > price.tierTokens;
  const input = beyond ? price.inputBeyond : price.input;
  const output = beyond ? price.outputBeyond : price.output;
  const dollars =
    usage.input_tokens * input +
    five * input * price.cacheWrite +
    hour * input * price.cacheWriteHour +
    read * input * price.cacheRead +
    usage.output_tokens * output;
  return dollars / 1_000_000;
}
