/**
 * The curator as the thinker asks for it: each thing the thinker's loop names for memory, answered with
 * data. Each call here does the asking that is not choosing (the words embedded, the thinker's state read as its
 * context stands, the store opened to read) and hands the rest to the plain functions over the store (`view.ts`,
 * `looks.ts`, `recent-history.ts`).
 *
 * Each is given the thinker's thinking as it stands, and reads off it where the thinker is in its work. Nothing is
 * kept between calls but the last state read, so asking again with nothing new asks the reader nothing.
 */

import type { Messages } from "../chat/messages.ts";
import type { Config } from "../config.ts";
import { hasMemory, keptAs, messageKeptAs } from "../learning/met.ts";
import { countTokens } from "../lib/tokens.ts";
import { logFor } from "../log/log.ts";
import type { Models } from "../models.ts";
import type { Context, Memory, Source, Stretch } from "../shared/context/types.ts";
import { depthOf, RECALL_DEPTH } from "../shared/recall-depth.ts";
import type { FirstLook } from "../shared/work-steps.ts";
import { openToRead, type Store } from "../store/store.ts";
import { instructionsFor } from "../thinker/instructions.ts";
import { endOf, firstHeld, type Thinking } from "../thinker/room.ts";
import type { InView } from "./candidates.ts";
import { inViewOf } from "./in-view.ts";
import { cuedLook, type Look, memoryBeside, smallLook } from "./looks.ts";
import { RANK_DEFAULTS } from "./rank.ts";
import { type Named, notedIn, type Recalled, recallById, recallByWords, say, shownBy } from "./recall.ts";
import { recentHistory } from "./recent-history.ts";
import type { Asked } from "./roots.ts";
import { stateReads } from "./state.ts";
import { curateView, type ViewChosen } from "./view.ts";

const log = logFor("curator");

export type Curator = ReturnType<typeof createCurator>;

export function createCurator({
  config,
  store,
  models,
  messages,
}: {
  config: Config;
  store: Store;
  models: Models;
  messages: Messages;
}) {
  const state = stateReads(models.stateReader, instructionsFor(config));
  const o = { count: countTokens };

  /** what a curation is asked with: a text (what the thinker just said it is doing, or words it gave), and its state */
  const asked = async ({ context }: Thinking, text: string, stop: AbortSignal): Promise<Asked> => ({
    starts: [],
    startsAlone: false,
    text: text.trim() === "" ? null : await models.embed(text, stop),
    state: await state.now(context, stop),
  });
  /** the store, opened to read for one call */
  const reading = <T>(read: (db: Store) => T): T => {
    const db = openToRead(store.filename);
    try {
      return read(db);
    } finally {
      db.close();
    }
  };
  /** what the thinker has in view already: what its context shows, and the regions whose thinking is still in it
   * (shown in no view, recall or look) */
  const inView = (db: Store, thinking: Thinking): InView => {
    const ownRegions = db
      .query<{ id: string }, [number]>("SELECT id FROM memories WHERE region_number >= ? ORDER BY region_number")
      .all(firstHeld(thinking))
      .map((row) => row.id);
    return inViewOf(thinking.context, ownRegions, endOf(thinking));
  };

  /** what an id the thinker gave names; a message by its number, where it is one the thinker has had */
  const namedBy = async (id: string, context: Context): Promise<Named | null> => {
    const number = /^C(\d+)$/.exec(id);
    if (number === null) {
      const shown = shownBy(id, context);
      return shown === null || !("attrs" in shown) ? shown : { is: "source", source: shown, keptAs: keptAs(shown) };
    }
    const [had] = await messages.thinker.wholeMessages([Number(number[1])]);
    const message = had === undefined ? undefined : messages.messageOf(had.id);
    if (had === undefined || message === undefined) {
      return null;
    }
    const attrs = { in: had.in, from: had.from };
    const source: Source = { ...had, is: "message", attrs, at: had.sent, beside: null, dismissed: false };
    return { is: "source", source, keptAs: messageKeptAs(message.id) };
  };

  /** a small look, between views or at a recall that asks for nothing; nothing where there is no state to ask with */
  const lookAround = async (thinking: Thinking, stop: AbortSignal): Promise<Look> => {
    const read = await state.now(thinking.context, stop);
    return read === null
      ? { memories: null, came: [], gave: 0, inView: 0, carried: 0 }
      : reading((db) => smallLook(db, read, inView(db, thinking), o));
  };

  return {
    /** the view at a cut, for what the thinker said it is doing (`thinking`: as the cut leaves it) */
    async view(thinking: Thinking, doing: string, stop: AbortSignal): Promise<ViewChosen> {
      const choose = async (): Promise<ViewChosen> => {
        const ask = await asked(thinking, doing, stop);
        return reading((db) => curateView(db, ask, inView(db, thinking), o));
      };
      return log.during("choosing a view", { doing }, choose, ({ came }) => ({ came }));
    },

    smallLook: (thinking: Thinking, stop: AbortSignal): Promise<Look> =>
      log.during("a small look", {}, () => lookAround(thinking, stop), lookCameTo),

    /** what the cues of one reply bring: their words together, a line each */
    async cued(cues: readonly string[], thinking: Thinking, stop: AbortSignal): Promise<Look> {
      const look = async (): Promise<Look> => {
        const ask = await asked(thinking, cues.join("\n"), stop);
        return reading((db) => cuedLook(db, ask, inView(db, thinking), o));
      };
      return log.during("looking for a cue", { cues }, look, lookCameTo);
    },

    /**
     * a `recall` answered. `firstLookAt`: the first look at a source, once one under way is done. A source whose
     * region is not learned has nothing in the store to walk from; what its look noted stands in for it. One that asks
     * for nothing is a small look around the thinker's state
     */
    async recall(
      args: Readonly<Record<string, unknown>>,
      thinking: Thinking,
      firstLookAt: (source: Source, stop: AbortSignal) => Promise<FirstLook | null>,
      stop: AbortSignal,
    ): Promise<Recalled> {
      const what = typeof args["what"] === "string" ? args["what"].trim() : "";
      const id = typeof args["id"] === "string" ? args["id"].trim() : "";
      const room = Math.min(RECALL_DEPTH[depthOf(args["depth"])], RANK_DEFAULTS.size);
      const byWords = async (words: string, line: string): Promise<Recalled> => {
        if (words === "") {
          return { text: line, memories: null };
        }
        const ask = await asked(thinking, words, stop);
        return reading((db) => recallByWords(db, ask, inView(db, thinking), room, o, line));
      };
      if (id === "" && what === "") {
        const { memories } = await lookAround(thinking, stop);
        return { text: memories === null ? say("recall_found-nothing") : "", memories };
      }
      if (id === "") {
        return byWords(what, "");
      }

      const named = await namedBy(id.replace(/^\[|\]$/g, "").toUpperCase(), thinking.context);
      if (named === null) {
        return byWords(what, say("recall_not-in-view", { id }));
      }
      const look =
        named.is === "source" && !reading((db) => named.keptAs !== null && hasMemory(db, named.keptAs))
          ? await firstLookAt(named.source, stop)
          : null;
      const ask = await asked(thinking, what, stop);
      const came = reading((db) => recallById(db, named, id, ask, inView(db, thinking), thinking.context.ids, room, o));
      if ("answer" in came) {
        return came.answer;
      }
      const words = [what, notedIn(look) || came.words.trim()].filter((one) => one !== "").join("\n");
      return byWords(words, came.line === "" && words === "" ? say("recall_asked-nothing") : came.line);
    },

    /** the memory the store keeps of a source just brought, to stand beside it */
    async beside(source: Source, thinking: Thinking): Promise<Memory | null> {
      // (a message is shown by its number, and kept under its own id)
      const message = source.is === "message" ? messages.messageOf(source.id) : undefined;
      const key = message === undefined ? keptAs(source) : messageKeptAs(message.id);
      return key === null ? null : reading((db) => memoryBeside(db, key, inView(db, thinking), o));
    },

    /** the recent history, for the thinking as a cut leaves it */
    recentHistory: (thinking: Thinking): Stretch => reading((db) => recentHistory(db, thinking)),
  };
}

/** What a look came to, for the log: how each memory came, and how many it gave, against those in view already. */
const lookCameTo = ({ came, gave, inView, carried }: Look) => ({ came, gave, inView, carried });
