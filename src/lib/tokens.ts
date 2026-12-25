/**
 * The one token count: an estimate from a text's length, made here with no tokenizer and no network.
 *
 * 3.1 characters a token is measured from what the thinker's provider itself reported: its input tokens over the
 * characters sent. It goes with the thinker's model: another tokenizer may need another number.
 */
export const CHARS_PER_TOKEN = 3.1;

/** A text's tokens, estimated: 0 for an empty text, otherwise at least 1. */
export function countTokens(text: string): number {
  if (!text) {
    return 0;
  }
  return Math.max(1, Math.ceil(text.length / CHARS_PER_TOKEN));
}
