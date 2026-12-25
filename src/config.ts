/**
 * A run's config: `config.toml` in the run's own folder, holding only what a person chooses for a run. Everything else
 * is fixed in code, and the container image and the API keys are settings of the environment. It is read
 * once, as the run starts, and checked then: a key not known, an effort that is no effort, a folder that is not there,
 * each said in one line naming it, before anything is started. (That a model exists shows only at its first call.)
 * Nothing in it is checked against an earlier start.
 *
 *     folder = "/home/sam/project"           # the folder the run works in (the thinker's container)
 *     folders = ["/home/sam/other"]          # other folders the thinker's container mounts, each by its own name
 *     time_zone = "Europe/Lisbon"            # the run's time zone, an IANA name; left out, this machine's
 *
 *     [speaker]                              # a chat with a speaker; left out (or `speaker = false`), there is none:
 *                                            # the person's lines reach the thinker, and what it says reaches the chat.
 *                                            # Read as a run starts, so it may be switched between runs of a chat
 *     model = "claude-opus-5-6"              # its own Claude model; left out, this
 *     effort = "medium"                      # low, medium, high, xhigh or max; left out, medium
 *     on_plan = true                         # through Claude Code, on the plan it is signed in to; left out, the API
 *
 *     [thinker]                              # the thinker's model, on OpenRouter (its reasoning has to be visible)
 *     model = "deepseek/deepseek-v4.1-flash-1214" # left out, this
 *     effort = "high"                        # minimal, low, medium, high or xhigh; left out, high
 *
 *     [shared]                               # the chat is shared with other harnesses; left out, it is not
 *     name = "North"                         # what this one is called there
 *     with = [{ name = "South", run = "..." }] # each of the others, and its run's folder
 *     numbers = { from = 90, step = 3, place = 1 } # the messages' numbers it gives: 91, 94, 97, and so on
 *
 *     [others]                               # the parts other than the thinker and the speaker, on OpenRouter
 *     model = "openai/gpt-6-luna"            # left out, this; asked at the provider's default effort
 *
 *     [memory]                               # how memory reaches the thinker
 *     small_looks = false                    # no small looks between its views; left out, true
 *
 *     [claude.dreamer]                       # a step run on a Claude model, in place of [others]:
 *     model = "claude-sonnet-5-6"            # first_look, memory_summaries or dreamer, each with a model of its own
 *     effort = "high"                        # low, medium, high, xhigh or max; left out, low
 *
 *     [claude]
 *     memory_summaries = false               # a step not on Claude, as first_look is where left out; left out,
 *                                            # memory summaries are on claude-haiku-5-5 at high, the dreamer on
 *                                            # claude-sonnet-5-6 at high
 *
 * What a key left out comes to is in `DEFAULTS`.
 */
import { statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { z } from "zod";
import { CLAUDE_ON_OPENROUTER, isClaudeModel } from "./driver/openrouter.ts";
import { isObject } from "./lib/json.ts";
import { isInside } from "./lib/paths.ts";
import { TIME_SCALE } from "./lib/time-scale.ts";
import { logFor } from "./log/log.ts";
import type { Numbers } from "./shared/messages.ts";

/** The speaker's efforts (Claude's). */
export const SPEAKER_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
/**
 * The steps that may run on a Claude model: only those whose requests never carry the thinker's reasoning. The provider
 * declines a request that shows another model's reasoning (`reasoning_extraction`), and a step is shown the work as the
 * thinker had it, so a step that is shown the reasoning stays off Claude. "first look": both reads of a source's first
 * look; "memory summaries": the summaries of the memories a region's learning or a dreamer's look changed; "dreamer": a
 * dreamer's look (the summaries after it go with "memory summaries").
 */
export const CLAUDE_STEPS = ["first look", "memory summaries", "dreamer"] as const;
export type ClaudeStep = (typeof CLAUDE_STEPS)[number];
/** Each step's key in the `[claude]` table. */
export const CLAUDE_KEYS = {
  "first look": "first_look",
  "memory summaries": "memory_summaries",
  dreamer: "dreamer",
} as const satisfies Record<ClaudeStep, string>;
/** A step's Claude model and effort. */
type ClaudeOn = Readonly<{ model: string; effort: (typeof SPEAKER_EFFORTS)[number] }>;

/** The thinker's efforts (OpenRouter's; none of them turns its reasoning off). */
export const THINKER_EFFORTS = ["minimal", "low", "medium", "high", "xhigh"] as const;

const name = z.string().trim().min(1, "is empty");
/** A model on OpenRouter: never one of Claude's, which go by a route of their own. */
const routerModel = name.refine((model) => !isClaudeModel(model), {
  error: (issue) => `"${String(issue.input)}" ${CLAUDE_ON_OPENROUTER}`,
});

/** A Claude model, for `[claude]`: on Claude's own route. */
const claudeModel = name.refine((model) => isClaudeModel(model), {
  error: (issue) => `"${String(issue.input)}" is not a Claude model: [claude] names one`,
});
/** A step in `[claude]`: a table naming its model, or `false` for not on Claude. */
const claudeStep = z
  .union([z.literal(false), z.strictObject({ model: claudeModel, effort: z.enum(SPEAKER_EFFORTS).optional() })])
  .optional();

/** A folder on this machine, named whole. */
const aFolder = name.refine((folder) => statSync(folder, { throwIfNoEntry: false })?.isDirectory() === true, {
  message: "is not a folder on this machine",
});

/** The file as written: every key but `folder` may be left out, and a key not known is a mistake. */
const Written = z.strictObject({
  folder: aFolder,
  folders: z.array(aFolder).optional(),
  time_zone: name
    .refine(
      (zone) => {
        try {
          new Intl.DateTimeFormat("en", { timeZone: zone });
          return true;
        } catch {
          return false;
        }
      },
      { message: "is not a time zone's name" },
    )
    .optional(),
  thinker: z.strictObject({ model: routerModel.optional(), effort: z.enum(THINKER_EFFORTS).optional() }).optional(),
  speaker: z
    .strictObject({
      model: name.optional(),
      effort: z.enum(SPEAKER_EFFORTS).optional(),
      on_plan: z.boolean().optional(),
    })
    .optional(),
  others: z.strictObject({ model: routerModel.optional() }).optional(),
  memory: z.strictObject({ small_looks: z.boolean().optional() }).optional(),
  shared: z
    .strictObject({
      name,
      with: z.array(z.strictObject({ name, run: aFolder })).min(1),
      numbers: z.strictObject({ from: z.int().min(1), step: z.int().min(2), place: z.int().min(0) }),
    })
    .optional(),
  claude: z.strictObject({ first_look: claudeStep, memory_summaries: claudeStep, dreamer: claudeStep }).optional(),
});

/** A chat shared with other harnesses: the name this one goes by there, each of the others, with its run's folder, and
 * which of the messages' numbers are this one's to give. */
export type SharedChat = Readonly<{
  name: string;
  with: readonly Readonly<{ name: string; run: string }>[];
  numbers: Numbers;
}>;

export type Config = Readonly<{
  /** null: this harness is the only one in its chat */
  shared: SharedChat | null;
  /** The folder the run works in, where the thinker's calls start. */
  folder: string;
  /**
   * Other folders the thinker's container mounts, each under `~/given` by its own name; none where the config names none.
   */
  folders: readonly string[];
  /** The run's time zone, an IANA name. */
  timeZone: string;
  thinker: Readonly<{ model: string; effort: (typeof THINKER_EFFORTS)[number] }>;
  /** `onPlan`: asked through Claude Code, on the plan it is signed in to, in place of the API (`driver/claude-code.ts`) */
  speaker: Readonly<{ model: string; effort: (typeof SPEAKER_EFFORTS)[number]; onPlan: boolean }>;
  /**
   * Whether the run has a speaker, which may be switched between a chat's runs: true where the config has a `[speaker]`
   * table. With none, `speaker` is the defaults and runs nothing, the person's lines reach the thinker as they are
   * sent, and what it says reaches the chat (`chat/messages.ts`).
   */
  withSpeaker: boolean;
  others: Readonly<{ model: string }>;
  /**
   * `smallLooks` (on unless the config says `small_looks = false`): between the thinker's views, a small curation by its
   * state alone once enough of its work has come since memory last did (`thinker/room.ts`, `smallLookDue`;
   * `curator/looks.ts`, `smallLook`). What a cut does is the same either way.
   */
  memory: Readonly<{ smallLooks: boolean }>;
  /**
   * The steps run on a Claude model in place of `[others]` (`CLAUDE_STEPS`), each with its own model
   * and effort; null: that step on `[others]`.
   */
  claude: Readonly<Record<ClaudeStep, ClaudeOn | null>>;
}>;

/** What a key left out comes to (the console shows them for a new run). */
export const DEFAULTS = {
  thinker: { model: "deepseek/deepseek-v4.1-flash-1214", effort: "high" },
  speaker: { model: "claude-opus-5-6", effort: "medium", onPlan: false },
  others: { model: "openai/gpt-6-luna" },
  // (what these run on where a config has the step and not its model. Memory summaries are on Haiku, the cheapest, at
  // high, where they read better than at low: a summary with a part missing is refused and asked for again
  // (`learning/read-summary.ts`). Either step is put on the other parts' model with `false` under `[claude]`. First
  // looks are not on Claude unless named)
  claude: {
    "first look": null,
    "memory summaries": { model: "claude-haiku-5-5", effort: "high" },
    dreamer: { model: "claude-sonnet-5-6", effort: "high" },
  },
} as const satisfies Pick<Config, "thinker" | "speaker" | "others" | "claude">;

/** The run's config, from `<run>/config.toml`, checked, the defaults filled in. Rejects saying each thing wrong. */
export async function readConfig(run: string): Promise<Config> {
  const path = join(run, "config.toml");
  let parsed: unknown;
  try {
    parsed = Bun.TOML.parse(await Bun.file(path).text());
  } catch (error) {
    throw new Error(`the run's config could not be read (${path}): ${error instanceof Error ? error.message : error}`);
  }
  // (`speaker = false`, a chat with no speaker, is taken off before the rest is checked, so that a `[speaker]` table is
  // checked as a table and its faults named one by one)
  const noSpeaker = isObject(parsed) && parsed["speaker"] === false;
  const checked = Written.safeParse(isObject(parsed) && noSpeaker ? { ...parsed, speaker: undefined } : parsed);
  const wrong = checked.success
    ? []
    : checked.error.issues.map((issue) => `${issue.path.join(".") || "the file"}: ${issue.message}`);
  if (checked.success) {
    const named = [checked.data.folder, ...(checked.data.folders ?? [])];
    for (const [i, folder] of named.entries()) {
      const key = i === 0 ? "folder" : `folders.${i - 1}`;
      // (the run's own folder never inside a folder the thinker reaches, where it could read and change the store and
      // the records)
      if (isInside(run, folder)) {
        wrong.push(
          `${key}: the run's own folder ${run} is inside the folder the thinker works in, ${folder}: the thinker can change that folder, so keep runs elsewhere`,
        );
        continue;
      }
      if (named.findIndex((one) => resolve(one) === resolve(folder)) < i) {
        wrong.push(`${key}: ${folder} is named twice`);
        continue;
      }
      // (each is placed in the thinker's container under `~/given` by its own name: `mountsOf`, `container/container.ts`)
      const same = named.find((one, j) => j < i && basename(resolve(one)) === basename(resolve(folder)));
      if (same !== undefined) {
        wrong.push(
          `${key}: ${folder} has the same name as ${same}, and each folder is placed in the thinker's space by its name (~/given/${basename(resolve(folder))})`,
        );
      }
    }
  }
  if (!checked.success || wrong.length > 0) {
    throw new Error(`the run's config is wrong (${path}): ${wrong.join("; ")}`);
  }
  const written = checked.data;
  return {
    folder: written.folder,
    folders: written.folders ?? [],
    timeZone: written.time_zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    thinker: {
      model: written.thinker?.model ?? DEFAULTS.thinker.model,
      effort: written.thinker?.effort ?? DEFAULTS.thinker.effort,
    },
    speaker: {
      model: written.speaker?.model ?? DEFAULTS.speaker.model,
      effort: written.speaker?.effort ?? DEFAULTS.speaker.effort,
      onPlan: written.speaker?.on_plan ?? DEFAULTS.speaker.onPlan,
    },
    withSpeaker: written.speaker !== undefined,
    others: { model: written.others?.model ?? DEFAULTS.others.model },
    memory: { smallLooks: written.memory?.small_looks ?? true },
    shared: written.shared ?? null,
    claude: {
      "first look": claudeOf(written.claude?.first_look, "first look"),
      "memory summaries": claudeOf(written.claude?.memory_summaries, "memory summaries"),
      dreamer: claudeOf(written.claude?.dreamer, "dreamer"),
    },
  };
}

/** A step's Claude model as written: left out, the default (none); `false`, not on Claude; else the model, at low unless said. */
function claudeOf(written: z.infer<typeof claudeStep>, step: ClaudeStep): ClaudeOn | null {
  return written === undefined
    ? DEFAULTS.claude[step]
    : written === false
      ? null
      : { model: written.model, effort: written.effort ?? "low" };
}

/** The steps a config runs on a Claude model, in words ("" none): "dreamer on claude-sonnet-5-6 at high, ...". */
function claudeWords(claude: Config["claude"]): string {
  return CLAUDE_STEPS.flatMap((step) => {
    const on = claude[step];
    return on === null ? [] : [`${step} on ${on.model} at ${on.effort}`];
  }).join(", ");
}

/**
 * The run's settings as this start takes them, written down and said: a line of the run's log for every start, afresh
 * or carried on, with the config as filled in (so a default changed in code, or `config.toml` edited between starts,
 * leaves its trace), and the line to say as the run starts.
 */
export function startedWith(run: string, config: Config, carriedOn: boolean): string {
  const how = carriedOn ? "carried on" : "afresh";
  // (whether its models are asked at OpenRouter's own address or one the environment set, as a rehearsal's stand-in
  // is, so that what reads the folder does not take a rehearsal for a paid run. The address is not written.)
  const provider = process.env["HARNESS_OPENROUTER_URL"]?.trim() ? "another address" : "openrouter";
  // (a rehearsal's run sleeps its timed waits shorter, `lib/time-scale.ts`: said, so it is never taken for a real run's)
  const scaled = TIME_SCALE === 1 ? {} : { timeScale: TIME_SCALE };
  logFor("run").happened("the run starts", { how, config, provider, ...scaled });
  return `${TIME_SCALE === 1 ? "" : `(a rehearsal: its timed waits sleep ${TIME_SCALE} of their seconds) `}the run ${carriedOn ? "is carried on" : "starts afresh"} in ${run}: the thinker on ${config.thinker.model} at ${config.thinker.effort}, ${config.withSpeaker ? `the speaker on ${config.speaker.model} at ${config.speaker.effort}` : "no speaker"}, the other parts on ${config.others.model}${config.memory.smallLooks ? "" : ", no small looks between views"}${claudeWords(config.claude) === "" ? "" : `, ${claudeWords(config.claude)}`}; working in ${config.folder}${config.folders.length === 0 ? "" : `, and reaching ${config.folders.join(", ")}`}, in ${config.timeZone}`;
}
