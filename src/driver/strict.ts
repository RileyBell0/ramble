/**
 * A tool's parameters as the Claude API's strict mode takes them, under which a call's arguments always fit them.
 * Strict mode wants every object closed to other properties. What it cannot take (an object open to others, a
 * recursive schema, limits on numbers, lengths or lists) leaves the tool as it was, sent without strict mode, and
 * why.
 */
/** Is `value` a plain object (not null, not a list)? */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The spec's parameters as strict mode takes them, or the reasons it can't (then `schema` is the spec unchanged). */
interface StrictSchema {
  readonly schema: Record<string, unknown>;
  readonly strict: boolean;
  readonly why: readonly string[];
}

/** Keywords strict mode rejects: numeric and string-length constraints. */
const REJECTED = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minLength", "maxLength"];

/** The keys whose value is one subschema, a list of them, or a table of them. */
const ONE = ["items", "not", "additionalProperties", "contains"];
const MANY = ["anyOf", "allOf", "oneOf", "prefixItems"];
const TABLE = ["properties", "$defs", "definitions", "patternProperties"];

function isObjectSchema(node: Record<string, unknown>): boolean {
  const { type } = node;
  return type === "object" || (Array.isArray(type) && type.includes("object")) || isObject(node["properties"]);
}

/** The subschemas directly under `node`. */
function children(node: Record<string, unknown>): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const key of ONE) {
    const value = node[key];
    if (isObject(value)) {
      out.push(value);
    } else if (key === "items" && Array.isArray(value)) {
      out.push(...value.filter(isObject));
    }
  }
  for (const key of MANY) {
    const value = node[key];
    if (Array.isArray(value)) {
      out.push(...value.filter(isObject));
    }
  }
  for (const key of TABLE) {
    const value = node[key];
    if (isObject(value)) {
      out.push(...Object.values(value).filter(isObject));
    }
  }
  return out;
}

/** What in this one node strict mode can't take (its subschemas apart). */
function unfitIn(node: Record<string, unknown>): string[] {
  const why = REJECTED.filter((key) => key in node).map((key) => `${key} (a constraint strict mode rejects)`);
  if ("additionalProperties" in node && node["additionalProperties"] !== false) {
    why.push("additionalProperties other than false");
  }
  const { minItems } = node;
  if (typeof minItems === "number" && minItems > 1) {
    why.push("minItems above 1");
  }
  for (const key of ["maxItems", "uniqueItems", "contains"]) {
    if (key in node) {
      why.push(`${key} (an array constraint strict mode rejects)`);
    }
  }
  return why;
}

/** Every `$ref` in a subtree. */
function refsIn(node: Record<string, unknown>): string[] {
  const own = typeof node["$ref"] === "string" ? [node["$ref"]] : [];
  return [...own, ...children(node).flatMap(refsIn)];
}

/** The node a local `$ref` ("#", "#/$defs/name") points to, or undefined. */
function resolve(root: Record<string, unknown>, ref: string): Record<string, unknown> | undefined {
  if (!ref.startsWith("#")) {
    return undefined;
  }
  let node: unknown = root;
  for (const part of ref
    .slice(1)
    .split("/")
    .filter((p) => p !== "")) {
    node = isObject(node) ? node[part.replaceAll("~1", "/").replaceAll("~0", "~")] : undefined;
  }
  return isObject(node) ? node : undefined;
}

/** Does a `$ref` reach itself again (a recursive schema)? */
function recursive(root: Record<string, unknown>): boolean {
  const reaches = (ref: string, path: readonly string[]): boolean => {
    if (path.includes(ref)) {
      return true;
    }
    const target = resolve(root, ref);
    return target !== undefined && refsIn(target).some((next) => reaches(next, [...path, ref]));
  };
  return refsIn(root).some((ref) => reaches(ref, []));
}

/** Every object in `node` closed to other properties (`additionalProperties: false`), in place. */
function close(node: Record<string, unknown>): void {
  if (isObjectSchema(node) && !("additionalProperties" in node)) {
    node["additionalProperties"] = false;
  }
  for (const child of children(node)) {
    close(child);
  }
}

/** The most optional properties the API takes across one request's strict tools. */
export const MAX_OPTIONAL = 24;

/** The optional properties in a schema: each property its object doesn't require, at every depth. */
export function optionalCount(node: Record<string, unknown>): number {
  const { properties, required } = node;
  const own = isObject(properties)
    ? Object.keys(properties).filter((key) => !(Array.isArray(required) && required.includes(key))).length
    : 0;
  return own + children(node).reduce((sum, child) => sum + optionalCount(child), 0);
}

/** Every reason in the tree strict mode can't take it. */
function unfitAll(node: Record<string, unknown>): string[] {
  return [...unfitIn(node), ...children(node).flatMap(unfitAll)];
}

/**
 * `parameters` for strict mode: a copy with every object closed; or, where strict mode can't take it, unchanged, and
 * why.
 */
export function strictSchema(parameters: Record<string, unknown>): StrictSchema {
  const why = [...new Set([...unfitAll(parameters), ...(recursive(parameters) ? ["a recursive schema"] : [])])];
  if (why.length > 0) {
    return { schema: parameters, strict: false, why };
  }

  const schema = structuredClone(parameters);
  close(schema);
  return { schema, strict: true, why: [] };
}
