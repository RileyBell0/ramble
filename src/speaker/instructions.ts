/**
 * What the speaker is told on every call, read fresh: its instructions (`instructions/speaker.md`), and its tools, the
 * ordinary ones first (`shared/tools/specs.ts`, run in its own container) and then its own. Each tool's texts are
 * `prompts/<name>_description.md`, those both sides share in `../shared/tools/prompts/`. Every spec of its own is closed
 * to other arguments.
 */

import { join } from "node:path";
import { wording } from "../lib/wording.ts";
import type { Instructions } from "../shared/request.ts";
import {
  ordinarySpecs,
  type Params,
  type Shared,
  type SharedTool,
  sharedSpec,
  toolSpec,
} from "../shared/tools/specs.ts";

/**
 * The speaker's own tools, in the order they are offered: those both sides have (`sharedSpec`), `discuss` to
 * the thinker; and its own.
 */
const OWN: readonly ([SharedTool, Shared] | [string, Params])[] = [
  ["reply", { properties: { text: { type: "string" }, to: { type: "string" } }, required: ["text"] }],
  ["acknowledge", {}],
  ["discuss", { fields: { other: "thinker" } }],
  ["forward", { properties: { id: { type: "string" }, recall: { type: "string" } }, required: [] }],
  // (`timeout`, optional: the seconds until it is woken where nothing wakes it before then, `speaker.ts`)
  ["wait", { properties: { timeout: { type: "number" } }, required: [] }],
  ["note", {}],
  ["dismiss", {}],
  // (what the thinker shares reaches it whole, and it may `open` it again. It has no `share` of its own: it forwards the
  // chat's messages, and `~/collab` is there for the rest)
  // (`ids` is required: an `open` naming nothing could bring in old things long out of its context)
  ["open", { properties: { ids: { type: "array", items: { type: "string" } } }, required: ["ids"] }],
];

export function instructions(): Instructions {
  const prompts = join(import.meta.dir, "prompts");
  return {
    text: wording(join(import.meta.dir, "instructions"), "speaker"),
    tools: [
      ...ordinarySpecs(),
      ...OWN.map(
        ([name, how]) =>
          "properties" in how
            ? toolSpec(prompts, name, { ...how, closed: true })
            : sharedSpec(name as SharedTool, { ...how, closed: true }), // cast: OWN pairs a shared tool's name with its Shared
      ),
    ],
  };
}
