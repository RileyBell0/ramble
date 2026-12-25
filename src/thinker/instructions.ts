/**
 * What the thinker is told on every call, read fresh: its instructions (`instructions/continuous.md`), and its tools,
 * the ordinary ones first and then its own. Its own tools' descriptions are `prompts/<name>_description.md`, those both
 * sides share in `../shared/tools/prompts/`. Every tool but `dismiss` is also offered with a `cue` (`withCue`).
 *
 * In a chat with no speaker (`speaker = false`): a text of its own (`instructions/continuous-no-speaker.md`), the same
 * tools without `share`, and `discuss`'s texts filled with "chat" where they name the other side.
 */

import { join } from "node:path";
import type { Config } from "../config.ts";
import { wording } from "../lib/wording.ts";
import { RECALL_DEPTH } from "../shared/recall-depth.ts";
import type { Instructions, ToolSpec } from "../shared/request.ts";
import { takesCue } from "../shared/tool-run.ts";
import {
  ordinarySpecs,
  type Params,
  type Shared,
  type SharedTool,
  sharedSpec,
  toolSpec,
} from "../shared/tools/specs.ts";

/**
 * The thinker's own tools, in the order they are offered: those both sides have (`sharedSpec`), `discuss` to
 * the other side (`other`: the speaker, or the chat where there is none) and without `recall`, the speaker's
 * suggestion to it; then its own. `share` only where there is a speaker to share with.
 */
const SHARE: [SharedTool, Shared] = ["share", { fields: { other: "speaker" } }];
const own = (other: string): readonly ([SharedTool, Shared] | [string, Params])[] => [
  ["note", {}],
  // (`ids` is required: an `open` naming nothing could bring in old messages long out of its context)
  ["open", { properties: { ids: { type: "array", items: { type: "string" } } }, required: ["ids"] }],
  ["discuss", { fields: { other }, leaving: ["recall"] }],
  ["acknowledge", {}],
  ["dismiss", {}],
  ...(other === "speaker" ? [SHARE] : []),
  [
    "recall",
    {
      properties: {
        what: { type: "string" },
        id: { type: "string" },
        depth: { type: "string", enum: Object.keys(RECALL_DEPTH) },
      },
      required: [],
    },
  ],
];

/**
 * A tool's spec with the thinker's `cue` after its own arguments: optional, text, described once for every tool
 * (`prompts/cue_description.md`). The thinker's alone: the speaker's tools are made from the same specs without it.
 * The tool never has it (`run-call.ts`, `withoutCue`).
 */
function withCue(spec: ToolSpec, description: string): ToolSpec {
  const parameters = spec.parameters as Readonly<{ properties: Readonly<Record<string, unknown>> }>; // cast: every spec here is `toolSpec`'s, an object schema
  return {
    ...spec,
    parameters: { ...parameters, properties: { ...parameters.properties, cue: { type: "string", description } } },
  };
}

/** The thinker's instructions and tools in this run, read fresh each time they are asked for. */
export const instructionsFor =
  ({ withSpeaker }: Pick<Config, "withSpeaker">) =>
  (): Instructions =>
    withSpeaker ? told("continuous", "speaker") : told("continuous-no-speaker", "chat");

function told(text: string, other: string): Instructions {
  const prompts = join(import.meta.dir, "prompts");
  const cue = wording(prompts, "cue_description");
  const tools = [
    ...ordinarySpecs(),
    ...own(other).map(
      ([name, how]) => ("properties" in how ? toolSpec(prompts, name, how) : sharedSpec(name as SharedTool, how)), // cast: `own` pairs a shared tool's name with its Shared
    ),
  ];
  return {
    text: wording(join(import.meta.dir, "instructions"), text),
    tools: tools.map((spec) => (takesCue(spec.name) ? withCue(spec, cue) : spec)),
  };
}
