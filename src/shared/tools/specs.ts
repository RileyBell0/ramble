/**
 * Tool specs as a model is told of them: each argument's schema here, as structure; every description, of a tool and of
 * each argument, in its file `<name>_description.md`, read fresh on every call. A file is the tool's description, then a
 * line `<argument>: ...` for each argument, in order.
 *
 * The ordinary tools (`read`, `grep`, `glob`, `list`, `edit`, `write`, `shell`) are the same on both sides, each run in
 * the side's own container: their texts are in `prompts/`. So are the texts of the shared tools, `acknowledge`, `note`,
 * `discuss`, `dismiss` and `share` (`sharedSpec`); every other tool's are in its side's own `prompts/`. The ordinary
 * tools' names, arguments and descriptions are opencode v2.4.3's (`list`'s, opencode v1.0.0's `ls`), adapted only where
 * ours answers differently (`../../container/tools/act.ts` says where and why).
 */

import { join } from "node:path";
import { wording } from "../../lib/wording.ts";
import type { ToolSpec } from "../request.ts";

type Schema = Readonly<Record<string, unknown>>;

/**
 * A tool's arguments: each one's schema, in the order its file describes them, and which are required; `closed`, no
 * other argument allowed (the speaker's: `additionalProperties: false`).
 */
export type Params = Readonly<{
  properties: Readonly<Record<string, Schema>>;
  required: readonly string[];
  closed?: boolean;
}>;

/**
 * A tool's spec: its descriptions read from `<folder>/<name>_description.md`, filled with `fields`, its schema from
 * `params`; the arguments in `leaving` read from the file but not offered (a side that does not take them).
 */
export function toolSpec(
  folder: string,
  name: string,
  params: Params,
  fields: Readonly<Record<string, string>> = {},
  leaving: readonly string[] = [],
): ToolSpec {
  const text = wording(folder, `${name}_description`, fields);
  const args = Object.keys(params.properties);
  const head: string[] = [];
  const found = new Map<string, string[]>();
  let current: string | null = null;
  for (const line of text.split("\n")) {
    const argument = args.find((one) => line.startsWith(`${one}: `) && !found.has(one));
    if (argument !== undefined) {
      current = argument;
      found.set(argument, [line.slice(argument.length + 2)]);
    } else if (current === null) {
      head.push(line);
    } else {
      found.get(current)?.push(line);
    }
  }
  const missing = args.filter((one) => !found.has(one));
  if (missing.length > 0) {
    throw new Error(`${name}_description.md: no line for ${missing.join(", ")} (write '<argument>: <description>')`);
  }
  const trimmed = (lines: readonly string[]): string => lines.join("\n").replace(/\n+$/, "");
  return {
    name,
    description: trimmed(head),
    parameters: {
      type: "object",
      properties: Object.fromEntries(
        args
          .filter((one) => !leaving.includes(one))
          .map((one) => [one, { ...params.properties[one], description: trimmed(found.get(one) ?? []) }]),
      ),
      required: params.required.filter((one) => !leaving.includes(one)),
      ...(params.closed === true ? { additionalProperties: false } : {}),
    },
  };
}

// opencode's numbers
const READ_LIMIT = 2000;
const SEARCH_LIMIT = 100;
const SHELL_TIMEOUT_MS = 120_000;

/** The ordinary tools, in the order they are offered: the reading ones, then those that act. */
const ORDINARY: readonly (readonly [string, Params, Readonly<Record<string, string>>])[] = [
  [
    "read",
    {
      properties: { path: { type: "string" }, offset: { type: "integer" }, limit: { type: "integer" } },
      required: ["path"],
    },
    { limit: String(READ_LIMIT) },
  ],
  [
    "grep",
    {
      properties: {
        pattern: { type: "string" },
        path: { type: "string" },
        include: { type: "string" },
        literal: { type: "boolean" },
        caseSensitive: { type: "boolean" },
        limit: { type: "integer" },
      },
      required: ["pattern"],
    },
    { limit: String(SEARCH_LIMIT) },
  ],
  [
    "glob",
    {
      properties: {
        pattern: { type: "string" },
        path: { type: "string" },
        hidden: { type: "boolean" },
        limit: { type: "integer" },
      },
      required: ["pattern"],
    },
    { limit: String(SEARCH_LIMIT) },
  ],
  [
    "list",
    { properties: { path: { type: "string" }, ignore: { type: "array", items: { type: "string" } } }, required: [] },
    {},
  ],
  [
    "edit",
    {
      properties: {
        path: { type: "string" },
        oldString: { type: "string" },
        newString: { type: "string" },
        replaceAll: { type: "boolean" },
      },
      required: ["path", "oldString", "newString"],
    },
    {},
  ],
  [
    "write",
    { properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] },
    {},
  ],
  [
    "shell",
    {
      properties: { command: { type: "string" }, workdir: { type: "string" }, timeout: { type: "integer" } },
      required: ["command"],
    },
    { timeout: String(SHELL_TIMEOUT_MS) },
  ],
];

/** The ordinary tools' specs, read fresh. */
export function ordinarySpecs(): ToolSpec[] {
  return ORDINARY.map(([name, params, fields]) => toolSpec(join(import.meta.dir, "prompts"), name, params, fields));
}

/**
 * The shared tools besides the ordinary ones, by name: every argument either side takes. `discuss`'s texts name the
 * other side (`{{other}}`), and only the speaker's takes `recall`, its suggestion to the thinker.
 */
const SHARED = {
  acknowledge: { properties: { to: { type: "string" } }, required: ["to"] },
  note: { properties: { text: { type: "string" }, path: { type: "string" } }, required: ["text", "path"] },
  discuss: {
    properties: {
      text: { type: "string" },
      to: { type: "string" },
      acknowledge: { type: "boolean" },
      recall: { type: "string" },
    },
    required: [],
  },
  dismiss: { properties: { source: { type: "string" } }, required: ["source"] },
  share: {
    properties: {
      to_share: {
        type: "array",
        items: {
          type: "object",
          properties: { id: { type: "string" }, note: { type: "string" } },
          required: ["id", "note"],
          additionalProperties: false,
        },
      },
    },
    required: ["to_share"],
  },
} as const satisfies Readonly<Record<string, Params>>;

/** How a side takes a shared tool: `closed` as `Params`'s, its texts filled with `fields`, without the arguments in `leaving`. */
export type Shared = Readonly<{
  closed?: boolean;
  fields?: Readonly<Record<string, string>>;
  leaving?: readonly string[];
}>;

/** One of the tools both sides have (`SHARED`), its texts in `prompts/`. */
export type SharedTool = keyof typeof SHARED;

export function sharedSpec(name: SharedTool, { closed = false, fields = {}, leaving = [] }: Shared = {}): ToolSpec {
  return toolSpec(join(import.meta.dir, "prompts"), name, { ...SHARED[name], closed }, fields, leaving);
}
