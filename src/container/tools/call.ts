/** What every tool shares: a call's arguments, its answer, and its refusal. */

export type Args = Readonly<Record<string, unknown>>;

/** A tool's answer: its text; the file it brought, as a source knows it, where it read one; `refused`, its refusal. */
export type Answer = Readonly<{ text: string; file?: string; refused?: true }>;

/** A refusal by the tool itself: its message is the answer, and it brings no source. */
export class Refused extends Error {}

/** Whether an optional argument is given: not left out, not blank. */
export const given = (value: unknown): value is string | number | boolean | readonly string[] =>
  value !== undefined && value !== null && !(typeof value === "string" && value.trim() === "");

/** A number argument, or `fallback` where none is given (or 0 is). */
export const numberOr = (value: unknown, fallback: number): number =>
  typeof value === "number" && value > 0 ? value : fallback;

/** A number argument as given, or undefined. */
export const numberGiven = (value: unknown): number | undefined => (typeof value === "number" ? value : undefined);

/** The most a tool's output holds (grep's lines, a command's kept tail), opencode's. */
export const OUTPUT_BYTES = 50 * 1024;
