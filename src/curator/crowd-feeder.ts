/**
 * The thread a feeding of the crowd is done in (`crowd-thread.ts`). A feeding is a long stretch of unbroken
 * arithmetic, a minute or more on a large store, and the speaker, the chat and the run's saves would stand still for
 * it. It makes the thinker's state at each new span of its work, reads the store's file through a connection of its
 * own, scores the states with scoring threads beside it (`crowd-scoring.ts`), and answers with the crowd as the
 * feeding left it.
 */

import { nearAlong } from "../shared/state-readings.ts";
import { openToReadBeside } from "../store/store.ts";
import { crowdOf } from "./crowd.ts";
import { crowdFed } from "./crowd-feed.ts";
import { acrossThreads } from "./crowd-scoring.ts";
import { type Answered, type Asked, sent } from "./crowd-thread.ts";

declare const self: Worker;

self.onmessage = ({ data }: MessageEvent<Asked>) => {
  let answer: Answered;
  try {
    const scoring = acrossThreads(data.scorers, data.heard);
    const spans = Array.from(data.tokens, (tokens, k) => ({
      tokens,
      vector: data.vectors.subarray(k * data.length, (k + 1) * data.length),
    }));
    const states = nearAlong(spans, data.first);
    scoring.heed();
    const db = openToReadBeside(data.path);
    try {
      const kept = data.kept === null ? null : { ids: data.kept.ids, crowd: crowdOf(data.kept.state) };
      // (a span nothing weighs at gives no state, so the walkers' spans are counted as the states they gave)
      const working =
        data.working === null
          ? undefined
          : {
              from: data.working.from,
              walked: nearAlong(spans.slice(0, data.first + data.working.walked), data.first).length,
            };
      const fed = crowdFed(db, kept, { model: data.model, states }, new Set(data.inFront), scoring, working);
      answer = { kept: sent(fed.kept), steps: states.length, seconds: fed.seconds };
    } finally {
      db.close();
    }
  } catch (error) {
    answer = { failed: error instanceof Error ? (error.stack ?? error.message) : String(error) };
  }
  self.postMessage(answer);
};
