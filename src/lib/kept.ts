/**
 * A value with Maps and Sets in it, made plain for `saved.json` and back again: a time as `{"instant": <ms>}`, a Map as
 * `{"map": [...entries]}`, a Set as `{"set": [...values]}`, a vector as `{"f32b64": "..."}` (its little-endian bytes in
 * base64: as a list of numbers a state reading takes about 85 KB; `{"f32": [...]}`, such a list, is read too),
 * everything else as JSON has it.
 */
export function plain(value: unknown): unknown {
  if (value instanceof Float32Array) {
    return { f32b64: Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString("base64") };
  }
  if (value instanceof Temporal.Instant) {
    return { instant: value.epochMilliseconds };
  }
  if (value instanceof Map) {
    return { map: [...value].map(([key, one]) => [plain(key), plain(one)]) };
  }
  if (value instanceof Set) {
    return { set: [...value].map(plain) };
  }
  if (Array.isArray(value)) {
    return value.map(plain);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, plain(one)]));
  }
  return value;
}

/** `plain`'s value made whole again. */
export function unplain(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(unplain);
  }
  if (value !== null && typeof value === "object") {
    const keys = Object.keys(value);
    const one = value as Record<string, unknown>; // cast: an object, read by key
    if (keys.length === 1 && keys[0] === "map" && Array.isArray(one["map"])) {
      return new Map((one["map"] as [unknown, unknown][]).map(([key, v]) => [unplain(key), unplain(v)])); // cast: as plain wrote it
    }
    if (keys.length === 1 && keys[0] === "instant" && typeof one["instant"] === "number") {
      return Temporal.Instant.fromEpochMilliseconds(one["instant"]);
    }
    if (keys.length === 1 && keys[0] === "f32b64" && typeof one["f32b64"] === "string") {
      const bytes = Buffer.from(one["f32b64"], "base64");
      return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    }
    if (keys.length === 1 && keys[0] === "f32" && Array.isArray(one["f32"])) {
      return Float32Array.from(one["f32"] as number[]); // cast: as plain wrote it
    }
    if (keys.length === 1 && keys[0] === "set" && Array.isArray(one["set"])) {
      return new Set((one["set"] as unknown[]).map(unplain)); // cast: as plain wrote it
    }
    return Object.fromEntries(Object.entries(one).map(([key, v]) => [key, unplain(v)]));
  }
  return value;
}
