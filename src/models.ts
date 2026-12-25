/**
 * Every model a run asks, made from its config: who each goes to, how big a reply may be, and what a
 * refusal falls back on. The settings are the constants here and the run's `config.toml`; a part is only given the
 * model it asks.
 *
 *   the thinker                       its config's model, on OpenRouter
 *   the speaker                       its config's model, on Claude: the API, or the person's own plan
 *   learning's jotting and filing     DeepSeek V4.1 Flash, the thinker's build of it where the thinker is on one
 *   every other part                  the config's `others` model, or the Claude model `[claude]` names for the step
 *
 * Each call is told to the run's log under the name of the part that made it.
 */

import type { ClaudeStep, Config } from "./config.ts";
import { claude } from "./driver/claude.ts";
import { claudeCode } from "./driver/claude-code.ts";
import { examplesOf, type Heard, type Model, modelOf, type Route, type Tried } from "./driver/driver.ts";
import { embedderFromEnv } from "./driver/embed.ts";
import { openRouter } from "./driver/openrouter.ts";
import { stateReaderFromEnv } from "./driver/state-reader.ts";
import { logCall, logFor } from "./log/log.ts";
import type { ToolSpec } from "./shared/request.ts";

/**
 * OpenRouter's hosts left out, on every route there. Some answer 400 to a request whose history holds a call with
 * arguments that are not a JSON object, and a malformed call goes back as the model wrote it. Makora leaves the `text`
 * out of `discuss` calls. Fireworks gives DeepSeek's thinking as the reply's text, which can run away into one line said
 * over and over, and seems to move system messages to the top. The second line's run DeepSeek at 4 bits.
 */
const IGNORED_HOSTS = [
  ...["open-inference", "relace", "coreweave", "cohere", "google-vertex", "baidu", "makora", "fireworks"],
  ...["primalabs", "modelrun", "wafer", "pearl-research", "hyperbolic", "sail-research", "inceptron"],
];

/** DeepSeek V4.1 Flash, its later build. The name with no number on its end is the earlier one, and stays that. */
export const DEEPSEEK = "deepseek/deepseek-v4.1-flash-1214";
/** The builds a chat may be on, the newest first. */
export const DEEPSEEK_BUILDS: readonly string[] = [DEEPSEEK, "deepseek/deepseek-v4.1-flash"];

/** The DeepSeek that jots and files, and answers what another model refuses: the thinker's own build where it is on
 * one, so that a chat is on one build throughout. */
export const deepSeekFor = (thinker: string): string => (DEEPSEEK_BUILDS.includes(thinker) ? thinker : DEEPSEEK);

/** The most a DeepSeek reply may be, in tokens: what most of its hosts allow. Asked, so that no host's
 * smaller default cuts it; the largest any allows would leave too little of its context for the request. */
const DEEPSEEK_MOST = 393_216;

/** The same for any other model, by model. One not named here asks for none: its ceiling is not known, and a
 * larger ask could be refused. */
const MOST_BY_MODEL: Readonly<Record<string, number>> = { "openai/gpt-6-luna": 128_000 };

/** The host jotting and filing are asked at first: on some others the model at times copies the stretch out instead of
 * jotting. Another answers where it cannot. */
const JOTTING_HOSTS = ["Crusoe"];

export type Models = ReturnType<typeof modelsFor>;

export function modelsFor(config: Config) {
  const heard =
    (part: string): Heard =>
    () =>
      logCall(part);
  const tried =
    (part: string): Tried =>
    (again) =>
      logFor(part).happened("a call is tried again", again);
  const link = (part: string, route: Route) => ({ route, heard: heard(part), tried: tried(part) });
  const deepSeek = (o: { effort?: string; reasoningOn?: boolean; order?: string[] } = {}): Route =>
    openRouter({ model: deepSeekFor(config.thinker.model), ignore: IGNORED_HOSTS, maxTokens: DEEPSEEK_MOST, ...o });

  /** One of the other parts' models. `step`: the step of `[claude]` it is, where it is one. `effort`: none, the
   * provider's own (a step on Claude has its own). */
  const other = (part: string, o: Readonly<{ step?: ClaudeStep; effort?: string }> = {}): Model => {
    const { step, effort } = o;
    const onClaude = step === undefined ? null : config.claude[step];
    const most = MOST_BY_MODEL[config.others.model];
    const route =
      onClaude === null
        ? openRouter({
            model: config.others.model,
            ignore: IGNORED_HOSTS,
            ...(effort === undefined ? {} : { effort }),
            ...(most === undefined ? {} : { maxTokens: most }),
          })
        : claude({ ...onClaude, cacheLife: "5m", step: part, cacheWhole: step !== "memory summaries" });
    return modelOf(link(part, route), link(part, deepSeek()));
  };

  const thinkerMost = DEEPSEEK_BUILDS.includes(config.thinker.model)
    ? DEEPSEEK_MOST
    : MOST_BY_MODEL[config.thinker.model];
  const thinkerRoute = openRouter({
    model: config.thinker.model,
    effort: config.thinker.effort,
    ignore: IGNORED_HOSTS,
    ...(thinkerMost === undefined ? {} : { maxTokens: thinkerMost }),
  });
  const thinker = (part: string): Model => modelOf(link(part, thinkerRoute));

  const speakerRoute = claude({ model: config.speaker.model, effort: config.speaker.effort, cacheLife: "1h" });
  const onPlan = config.speaker.onPlan ? claudeCode(config.speaker) : null;
  const speaker = (part: string): Model => onPlan?.(heard(part), tried(part)) ?? modelOf(link(part, speakerRoute));

  const embedder = embedderFromEnv(heard("embedder"));

  return {
    thinker: {
      reply: thinker("thinker"),
      pause: thinker("thinker pause"),
      cleanUp: thinker("thinker clean-up"),
      /** a call to each tool as its model writes one */
      examples: (tools: readonly ToolSpec[]) => examplesOf(thinkerRoute, tools),
    },
    speaker: {
      reply: speaker("speaker"),
      cleanUp: speaker("speaker clean-up"),
      summary: other("speaker summary"),
      examples: (tools: readonly ToolSpec[]) => examplesOf(speakerRoute, tools),
    },
    /** the cutter's, and the hold read's */
    cutter: other("cutter"),
    firstLook: other("reading", { step: "first look" }),
    briefLook: other("reading", { step: "first look", effort: "low" }),
    frontSummary: other("summary"),
    learning: {
      jotting: modelOf(link("learning", deepSeek({ reasoningOn: true, order: JOTTING_HOSTS }))),
      filing: modelOf(link("learning", deepSeek({ effort: "low", order: JOTTING_HOSTS }))),
      linking: other("learning"),
      summaries: other("learning", { step: "memory summaries" }),
    },
    dreamer: {
      look: other("dreamer", { step: "dreamer" }),
      summaries: other("dreamer summary", { step: "memory summaries" }),
    },
    /** null: none is set */
    embedder,
    stateReader: stateReaderFromEnv(heard("state reader")),
    /** one text embedded as a question is; null: no embedder */
    embed: async (text: string, stop: AbortSignal) => {
      const [vector] = embedder === null ? [] : await embedder.embed([text], stop);
      return embedder === null || vector === undefined
        ? null
        : { model: embedder.model, vector: Float32Array.from(vector) };
    },
  };
}
