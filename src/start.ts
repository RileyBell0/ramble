/**
 * The start of a run, and its end. It opens what the parts share, creates the parts, runs their loops side by side
 * until one ends or the run is paused, saves where each got to, and closes up. Each part looks after its own work and
 * its own state; nothing is worked out here.
 *
 * A run's own folder:
 * - `config.toml`, the run's config (`config.ts`);
 * - `saved.json`, where each part stands, to carry on from, and `crowd.bin`, the curator's crowd (`saved.ts`);
 * - `chat.jsonl` and `messages.jsonl`, the chat and every message (`chat/messages.ts`);
 * - `memory/store.sqlite`, the run's memory (`store/store.ts`);
 * - `log.sqlite` and `calls/`, what each part did and every model call (`log/log.ts`);
 * - `learning/`, what the models answered in steps of several requests, so one a pause stops asks nothing twice
 *   (`shared/answers-kept.ts`);
 * - `thinker/` and `speaker/`, each side's home, and `collab/`, the folder the two share;
 * - `sandbox-tools/<side>/`, the child bundled for each side's container (`container/container.ts`).
 */

import { join } from "node:path";
import { openMessages } from "./chat/messages.ts";
import type { Config } from "./config.ts";
import { openContainers } from "./container/container.ts";
import { createCurator } from "./curator/curator.ts";
import { createDreamer } from "./dreamer/create-dreamer.ts";
import { createLearning } from "./learning/create-learning.ts";
import { type Ended, endedOn } from "./lib/ended.ts";
import { type Models, modelsFor } from "./models.ts";
import { crowdSavedIn, openSaves, type Saved } from "./saved.ts";
import { answersKept } from "./shared/answers-kept.ts";
import type { Asking } from "./shared/look.ts";
import { createSpeaker } from "./speaker/create-speaker.ts";
import { openStore } from "./store/store.ts";
import { createThinker } from "./thinker/create-thinker.ts";
import { createBackground, learnedInStore } from "./work/work.ts";

/** The person's asking for a new view: `ask` is what is called for it, and `early` that it was before there was a thinker. */
export type ViewAsks = { ask: () => void; early: boolean };

export async function start(run: string, config: Config, saved: Saved, pause: AbortSignal, views: ViewAsks) {
  // 1. open what the parts share
  const containers = await openContainers(run, config);
  const store = openStore(run);
  const saves = openSaves(run);
  const changed = saves.due;
  const messages = openMessages(
    { run, withSpeaker: config.withSpeaker, shared: config.shared, changed },
    saved.messages,
  );
  const answers = answersKept(join(run, "learning"));
  const models = withAnswersKept(modelsFor(config), answers.kept);

  // 2. create the parts, each from its own bit of the save
  const curator = createCurator(
    { config, store, models, messages },
    { crowd: crowdSavedIn(run), thinking: saved.thinker.thinking },
  );
  const learning = createLearning({ run, config, store, models, messages }, saved.learning);
  const dreamer = createDreamer({ run, store, models });
  const background = createBackground(
    { store, learning, dreamer, models, messages, changed },
    learnedInStore(saved.background, saved.thinker.thinking, store),
  );
  const thinker = createThinker(
    { config, models, messages, curator, background, changed, container: containers.thinker },
    saved.thinker,
  );
  views.ask = thinker.askForView;
  if (views.early) {
    thinker.askForView();
  }
  const speaker =
    containers.speaker === null
      ? null
      : createSpeaker({ models, messages, changed, container: containers.speaker }, saved.speaker);

  // 3. run the loops until one ends or the run is paused, saving as they go
  saves.begin(
    () => ({
      messages: messages.state(),
      thinker: thinker.state(),
      speaker: speaker?.state() ?? saved.speaker,
      learning: learning.state(),
      background: background.state(),
    }),
    curator.state,
  );
  const ended = await runUntilStopped(
    { thinker, ...(speaker === null ? {} : { speaker }), work: background, chat: messages.watcher },
    pause,
  );

  // 4. let what is being written finish, save where each part got to, and close up
  await background.settle();
  await answers.settle();
  await saves.end();
  store.close();
  await containers.close();
  return ended;
}

/** The models, those asked in steps of several requests remembering what they answered. */
function withAnswersKept(models: Models, kept: (model: Asking) => Asking): Models {
  const { thinker, firstLook, briefLook, learning, dreamer } = models;
  return {
    ...models,
    thinker: { ...thinker, cleanUp: kept(thinker.cleanUp) },
    firstLook: kept(firstLook),
    briefLook: kept(briefLook),
    learning: {
      jotting: kept(learning.jotting),
      filing: kept(learning.filing),
      linking: kept(learning.linking),
      summaries: kept(learning.summaries),
    },
    dreamer: { look: kept(dreamer.look), summaries: kept(dreamer.summaries) },
  };
}

type Loop = Readonly<{ run(stop: AbortSignal): Promise<Ended> }>;

/** The loops run side by side. When one ends, for any reason, or the run is paused, all of them stop -> how each
 * ended. */
async function runUntilStopped(
  loops: Readonly<Record<string, Loop>>,
  pause: AbortSignal,
): Promise<Record<string, Ended>> {
  const oneEnded = new AbortController();
  const stop = AbortSignal.any([pause, oneEnded.signal]);
  const ends = Object.entries(loops).map(async ([name, loop]) => {
    const ended = await loop.run(stop).catch(endedOn);
    oneEnded.abort();
    return [name, ended] as const;
  });
  return Object.fromEntries(await Promise.all(ends));
}
