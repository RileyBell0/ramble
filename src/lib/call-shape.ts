/**
 * What is wrong with a tool call's structure, against the tool's parameters as its spec gives them, so that a model that
 * gets a call wrong can be told so and answer again. The API's strict mode alone does not hold every call to its spec:
 * where a tool goes without it, a call can come with a required field missing, a field of the wrong type, a value
 * outside the field's listed values (`enum`), or a field the tool does not have. Each is found here as a structured item
 * (where, what kind of fault, what was expected), never as words: the words a model is told are prompt files
 * (`shared/tools/prompts/call_fault-*.md`). Structure only: what a free-text field's words say is never read.
 *
 * A field given as null is taken as left out (a model often writes an optional field so), and
 * `withoutNulls` drops it before the call is taken, so no null reaches a step or the store.
 *
 * Read from the parameters: `type` (one or a list), `properties`, `required`, `items`, `enum` and
 * `additionalProperties` (an object whose spec names its fields takes no others unless it says
 * `additionalProperties: true` or gives a schema for them, as strict mode closes every object). Anything else in a spec
 * is not checked. `open`: fields whose `enum` is not held to (where a step keeps an unknown value, as
 * Link's `as`: an unknown kind is kept as `other` with its word), by their place (`as`, `rests_on[].on`).
 */
/** Is `value` a plain object (not null, not a list)? */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One thing wrong with a call: where (`text`, `rests_on[0].on`), what kind of fault, and what was expected. */
export interface CallFault {
  readonly place: string;
  /** missing: a required field left out; type: not of its type; value: not one of its listed values; unknown: no field of the tool */
  readonly kind: "missing" | "type" | "value" | "unknown";
  /** for `type` the JSON-schema types it may be, for `value` its listed values (JSON-written); else none */
  readonly expected: readonly string[];
}

/** A field's place in the call, as the model wrote it: `text`, `rests_on[0].on`. */
function placeOf(path: string, field: string): string {
  return path === "" ? field : `${path}.${field}`;
}

/** A place with its list positions taken out (`rests_on[0].on` -> `rests_on[].on`), as `open` names fields. */
const shapeOf = (place: string): string => place.replace(/\[\d+\]/g, "[]");

/** Is `value` of the JSON-schema type `type`? */
function isType(value: unknown, type: string): boolean {
  switch (type) {
    case "string":
      return typeof value === "string";
    case "array":
      return Array.isArray(value);
    case "object":
      return isObject(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    default:
      return true; // a type this does not know: not checked
  }
}

/** The faults in one value at `place`, against its schema. */
function faultsIn(schema: unknown, value: unknown, place: string, open: ReadonlySet<string>): CallFault[] {
  if (!isObject(schema)) {
    return [];
  }
  const types =
    typeof schema["type"] === "string" ? [schema["type"]] : Array.isArray(schema["type"]) ? schema["type"] : [];
  const known = types.filter((type): type is string => typeof type === "string");
  if (known.length > 0 && !known.some((type) => isType(value, type))) {
    return [{ place, kind: "type", expected: known }];
  }
  if (Array.isArray(schema["enum"]) && !open.has(shapeOf(place)) && !schema["enum"].includes(value)) {
    return [{ place, kind: "value", expected: schema["enum"].map((choice) => JSON.stringify(choice)) }];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, i) => faultsIn(schema["items"], item, `${place}[${i}]`, open));
  }
  if (isObject(value)) {
    return objectFaults(schema, value, place, open);
  }
  return [];
}

/** The faults in one object's fields: each required one left out, each wrong, each the object does not have. */
function objectFaults(
  schema: Record<string, unknown>,
  value: Record<string, unknown>,
  path: string,
  open: ReadonlySet<string>,
): CallFault[] {
  const properties = isObject(schema["properties"]) ? schema["properties"] : null;
  const required = Array.isArray(schema["required"]) ? schema["required"].filter((f) => typeof f === "string") : [];
  const given = (field: string): boolean => value[field] !== undefined && value[field] !== null;
  const missing = required
    .filter((field) => !given(field))
    .map((field): CallFault => ({ place: placeOf(path, field), kind: "missing", expected: [] }));
  const free = schema["additionalProperties"] === true || isObject(schema["additionalProperties"]);
  const inField = Object.entries(value).flatMap(([field, inner]): CallFault[] => {
    if (inner === undefined || inner === null) {
      return [];
    }
    const declared = properties?.[field];
    if (declared === undefined) {
      return properties === null || free ? [] : [{ place: placeOf(path, field), kind: "unknown", expected: [] }];
    }
    return faultsIn(declared, inner, placeOf(path, field), open);
  });
  return [...missing, ...inField];
}

/** What is wrong with a call's arguments, against its tool's parameters; none: nothing. No object: nothing checked. */
export function callFaults(
  parameters: unknown,
  args: Record<string, unknown>,
  open: readonly string[] = [],
): CallFault[] {
  return isObject(parameters) ? objectFaults(parameters, args, "", new Set(open)) : [];
}

/** A value with every null field of its objects taken out, at any depth (a list's items kept, a null item too). */
function dropNulls(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(dropNulls);
  }
  if (isObject(value)) {
    return Object.fromEntries(
      Object.entries(value).flatMap(([field, inner]) => (inner === null ? [] : [[field, dropNulls(inner)]])),
    );
  }
  return value;
}

/**
 * A call's arguments with each field given as null taken out, at any depth, so a null never reaches a step or the
 * store: a required one left so is a fault (`callFaults`), an optional one is as if left out. -> the same object where
 * there was none.
 */
export function withoutNulls(args: Record<string, unknown>): Record<string, unknown> {
  const has = (value: unknown): boolean =>
    value === null || (Array.isArray(value) && value.some(has)) || (isObject(value) && Object.values(value).some(has));
  return Object.values(args).some(has) ? (dropNulls(args) as Record<string, unknown>) : args; // cast: an object in, an object out
}
