/**
 * A model's call's fields, loosely typed: the one place such a value becomes text
 * or a list. A value left empty (null, blank text, [] or {}) is not given; 0 and false are values.
 */

/** A JSON object: not null, not an array. */
export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isGiven(value: unknown): boolean {
  if (value === null || value === undefined) {
    return false;
  }
  if (typeof value === "string") {
    return value.trim() !== "";
  }
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  return typeof value !== "object" || Object.keys(value).length > 0;
}

/** A value as text: "" when it is not given, a string as it is, a list or an object as JSON, else `String(v)`. */
export function text(value: unknown): string {
  if (!isGiven(value)) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** A value given as a list: its items; anything else is no items. */
export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Text a model wrote, as a learning keeps it: trimmed, unwrapped from <> and backticks. */
export function clean(written: string): string {
  const trimmed = written.trim();
  const unwrapped =
    trimmed.length >= 2 && trimmed[0] === "<" && trimmed.at(-1) === ">" ? trimmed.slice(1, -1).trim() : trimmed;
  return unwrapped
    .trim()
    .replace(/^[`]+|[`]+$/g, "")
    .trim();
}
