/**
 * JSON in a canonical form: `JSON.stringify` with every object's keys sorted, so the same value always gives the same
 * text (the wording digests, the keys a repeated call is known by, the notes the store keeps).
 */
export function sortedJson(value: unknown, indent?: number): string {
  return JSON.stringify(
    value,
    (_key, v: unknown) =>
      isObject(v) ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v,
    indent,
  );
}

/** A JSON object (or any object that is not an array): its keys are open, its values not yet read. */
export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
