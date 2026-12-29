/**
 * The curator as the thinker asks for it: each thing the thinker's loop names for memory, answered with
 * data. Each call here does the asking that is not choosing (the words embedded, the thinker's state read as its
 * context stands, the store opened to read) and hands the rest to the plain functions over the store (`view.ts`,
 * `looks.ts`, `recent-history.ts`).
 *
 * Each is given the thinker's thinking as it stands, and reads off it where the thinker is in its work. Two things
 * are kept between calls: the last state read, so asking again with nothing new asks the reader nothing; and the crowd
 * (`crowd.ts`), with how far into the thinker's work it has been fed. The crowd is the curator's part of what a run
 * saves (`state`), and a run carried on is given it back as its file held it (`crowd-saved.ts`).
 *
 * Every reading of the crowd is the same four moves (`lookedFrom`, and `view` after a cut's `follow`): it is fed the
 * work it has not had, up to where the thinking stands; the words asked with, where there are any, are put in; it
 * settles; and the memories are taken from where it then stands. At a look, and at a view added with no cut, the
 * feeding is a catching-up; at a cut the smell is worked out as well, over the whole stretch since the last cut
 * (`crowd-feed.ts`), so that what has just left the front of the thinker has the smell of all of it. A view at a cut, a small look, the look for a
 * reply's cues and a recall by words are all read so. Where any of the four cannot be done, what was asked fails as
 * it does where the thinker's state cannot be read: nothing is found another way, nothing is taken from a crowd that
 * is behind or has not had its words, and the crowd is left as it was before. A recall by id is another asking, a
 * walk from the thing named: nothing is taken from the crowd for it, but where it has words the crowd is fed up to
 * here and given them, as it is given any others (`wordsPutIn`). With no state reader at all there is never a crowd,
 * and each is found by its roots and the walk from them.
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
import { crowdSettled, crowdWorded, mostStoodOn, smellOf } from "./crowd-feed.ts";
import { type CrowdSaved, crowdFromBytes, whyNotOf } from "./crowd-saved.ts";
import { crowdFedApart } from "./crowd-thread.ts";
import { inViewOf } from "./in-view.ts";
import { cuedLook, type Look, memoryBeside, smallLook } from "./looks.ts";
import { RANK_DEFAULTS, wordsNear } from "./rank.ts";
import { Reads } from "./reads.ts";
import { type Named, notedIn, type Recalled, recallById, recallByWords, say, shownBy } from "./recall.ts";
import { recentHistory } from "./recent-history.ts";
import { type Asked, visibleMemories } from "./roots.ts";
import { stateReads } from "./state.ts";
import { curateView, type ViewChosen } from "./view.ts";

const log = logFor("curator");

export type Curator = ReturnType<typeof createCurator>;

/** What a run carried on gives the curator back: the bytes of its saved crowd (null: none was saved), and the thinking
 * the run saved, which says whether that crowd is this run's. */
export type SavedForCurator = Readonly<{ crowd: Uint8Array | null; thinking: Thinking }>;

export function createCurator(
  {
    config,
    store,
    models,
    messages,
  }: {
    config: Config;
    store: Store;
    models: Models;
    messages: Messages;
  },
  saved: SavedForCurator,
) {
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
  /** the saved crowd, where it is whole and this run's; otherwise none, and the run starts one the next time the
   * crowd is fed, at a cut or a look. A run begun afresh has none to miss, so only a run carried on says that it
   * found none */
  const takenUp = (): CrowdSaved | null => {
    const none = (why: string): null => {
      log.happened("the saved crowd was not taken up", { why });
      return null;
    };
    if (saved.crowd === null) {
      return endOf(saved.thinking) === 0 ? null : none("there is none");
    }
    try {
      const read = crowdFromBytes(saved.crowd);
      if ("not" in read) {
        return none(read.not);
      }
      const why = reading((db) => whyNotOf(read, db, endOf(saved.thinking)));
      if (why !== null) {
        return none(why);
      }
      log.happened("the saved crowd was taken up", {
        places: read.ids.length,
        steps: read.crowd.steps,
        fedTo: read.fedTo,
      });
      return read;
    } catch (error) {
      return none(String(error));
    }
  };
  /** the crowd, with how many blocks of the thinking, from its very beginning, it has been fed, the smell as its last
   * working-out left it, and the moment it was last settled at (null: none yet) */
  let crowd: CrowdSaved | null = takenUp();
  /** why the last feeding at a cut did not come about (null: it did, or none has been tried) */
  let notFed: string | null = null;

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
    if (read === null) {
      return { memories: null, came: [], gave: 0, inView: 0, carried: 0 };
    }
    const ask: Asked = { starts: [], startsAlone: false, text: null, state: read };
    return lookedFrom(thinking, ask, "", stop, (db, stoodOn) =>
      smallLook(db, read, inView(db, thinking), { ...o, crowd: stoodOn }),
    );
  };

  /** what is in front of the thinker, which the crowd sets aside: its recent history, and the regions whose thinking
   * is still in its context */
  const inFrontOf = (db: Store, thinking: Thinking): Set<string> => {
    const { recent, ownRegions } = inView(db, thinking);
    return new Set([...recent, ...ownRegions]);
  };

  /** the crowd fed the work it has not yet had, read off `before`, with what stays in `after` set aside: the blocks of
   * the thinking still in the context that it was not fed, and nothing else of the request. `working`: the smell is
   * worked out as well, as at a cut: the work is read from where the last working-out stood, as much of it as is
   * still in the context, and the walkers take their steps only for what they have not had (`again`: how many steps were the
   * smell's alone). `lost`: how many blocks left the context before the walkers were fed them; `lostToSmell`, at a
   * working-out: how many left before the smell was worked out over them, which a look may since have fed the
   * walkers; `unread`: how many bytes of the new work the reader's window left out. All are passed over. With nothing new the crowd it holds is still brought over to the
   * store as it now stands, since memories are made and what is in front changes between feedings. The feeding is
   * done in a thread of its own, so the run goes on meanwhile; one that is stopped or fails leaves the crowd, and how
   * far it is fed, as they were */
  const feedCrowd = async (before: Thinking, after: Thinking, working: boolean, stop: AbortSignal) => {
    const had = crowd;
    const fedTo = had?.fedTo ?? 0;
    const lost = Math.max(0, before.left - fedTo);
    const from = working ? (had?.worked?.to ?? 0) : fedTo;
    const gone = working ? { lost, lostToSmell: Math.max(0, before.left - from) } : { lost };
    const read = await state.along(before.context, from - before.left, stop, fedTo - before.left);
    if (read === null) {
      return { steps: 0, ...gone };
    }
    const work = read === "nothing new" ? { model: "", spans: [], first: 0, walked: 0, unread: 0 } : read;
    // (a crowd is begun by its first step: with no step to take and none held, there is none yet)
    if (had === null && work.first >= work.spans.length) {
      return { steps: 0, ...gone, unread: work.unread };
    }
    const inFront = reading((db) => inFrontOf(db, after));
    const out = working ? { from: had?.worked?.smell ?? null, walked: work.walked } : undefined;
    const { kept, steps, seconds } = await crowdFedApart(store.filename, had, work, inFront, stop, out);
    const worked = working ? { smell: smellOf(kept), to: endOf(before) } : (had?.worked ?? null);
    crowd = { ...kept, fedTo: endOf(before), worked, settled: had?.settled ?? null };
    const again = working ? { again: work.walked } : {};
    return { steps, ...gone, unread: work.unread, places: kept.ids.length, seconds, ...again };
  };

  /** the crowd given the words it is read with (what the thinker said it is doing, or what a recall or a reply's
   * cues asked for; `said`) and its settling steps, and kept so. It is settled once for a moment: asked again where
   * the thinking has not gone on and the words are the same, it is read as it stands, so the same words are not put
   * in twice. The moment is kept with the crowd and saved with it, so a run carried on does not settle on them
   * again either. A failure here is not caught: what was being read fails with it */
  const settled = (fed: CrowdSaved, ask: Asked, thinking: Thinking, said: string): CrowdSaved => {
    const at = { end: endOf(thinking), said: said.trim() };
    if (fed.settled !== null && fed.settled.end === at.end && fed.settled.said === at.said) {
      return fed;
    }
    const began = performance.now();
    const text = ask.text;
    const kept = reading((db) => {
      const words = text === null ? null : wordsNear(new Reads(db), visibleMemories(db), text);
      return crowdSettled(db, fed, words, inFrontOf(db, thinking));
    });
    crowd = { ...kept, fedTo: fed.fedTo, worked: fed.worked, settled: at };
    log.happened("the crowd settled", { words: text !== null, seconds: (performance.now() - began) / 1000 });
    return crowd;
  };

  /** something done with the crowd that either comes about whole or leaves the crowd as it was before it. A run
   * stopped on a failure is carried on by asking again, and what was asked puts its words in then: left in from the
   * time that failed, they would be in twice */
  const orAsItWas = async <T>(done: () => Promise<T> | T): Promise<T> => {
    const had = crowd;
    try {
      return await done();
    } catch (error) {
      crowd = had;
      throw error;
    }
  };

  /** the crowd fed the work it has not had, up to where the thinking stands, between cuts: the thinker has gone on
   * since the crowd was last fed. A feeding that fails is not caught */
  const caughtUp = async (thinking: Thinking, stop: AbortSignal): Promise<void> => {
    if (models.stateReader !== null && (crowd === null || crowd.fedTo !== endOf(thinking))) {
      await fedLogged(thinking, thinking, false, stop);
    }
  };

  /** a feeding, in the run's record */
  const fedLogged = (before: Thinking, after: Thinking, working: boolean, stop: AbortSignal) =>
    log.during(
      "feeding the crowd",
      {},
      () => feedCrowd(before, after, working, stop),
      (fed) => fed,
    );

  /** the crowd's places, the most stood on first, once it has been given `ask`'s words and has settled (`said`: what
   * the words were, which with where the thinking stands says whether it has settled on them already). None where no
   * crowd has been begun, there being no work of the thinker's read yet to begin one on. Null: there is no state
   * reader, so there is never a crowd, and what was asked is found by its roots and the walk */
  const takenFrom = (ask: Asked, thinking: Thinking, said: string): readonly string[] | null =>
    models.stateReader === null ? null : crowd === null ? [] : mostStoodOn(settled(crowd, ask, thinking, said));

  /** a look between cuts, or a view added with no cut, drawn from where the crowd stands (`drawn`), once the crowd
   * has been fed up to here: it is of where the thinker is now. One that fails at any of it leaves the crowd as it
   * was */
  const lookedFrom = <T>(
    thinking: Thinking,
    ask: Asked,
    said: string,
    stop: AbortSignal,
    drawn: (db: Store, stoodOn: readonly string[] | null) => T,
  ): Promise<T> =>
    orAsItWas(async () => {
      await caughtUp(thinking, stop);
      const stoodOn = takenFrom(ask, thinking, said);
      return reading((db) => drawn(db, stoodOn));
    });

  /** the crowd given the words of a recall by id, which is answered by a walk and takes nothing from the crowd: it
   * is fed up to here, as for a look, and the words are put in. It is given no settling steps, and it is not read:
   * whatever reads it next settles it, on these words with its own. With no words, or no crowd, nothing is done */
  const wordsPutIn = (thinking: Thinking, ask: Asked, stop: AbortSignal): Promise<void> =>
    orAsItWas(async () => {
      const text = ask.text;
      if (models.stateReader === null || text === null) {
        return;
      }
      await caughtUp(thinking, stop);
      const fed = crowd;
      if (fed === null) {
        return;
      }
      const kept = reading((db) =>
        crowdWorded(db, fed, wordsNear(new Reads(db), visibleMemories(db), text), inFrontOf(db, thinking)),
      );
      crowd = { ...kept, fedTo: fed.fedTo, worked: fed.worked, settled: fed.settled };
      log.happened("the crowd was given words", {});
    });

  return {
    /** the crowd as it stands, for the run's save (null: none yet). A feeding makes a new one and so does a settling,
     * each leaving the last as it was, so what is handed out here is never changed afterwards */
    state: (): CrowdSaved | null => crowd,

    /**
     * The thinker's work followed at a cut: called before any of it leaves. The walkers have had all of it by then,
     * what they were fed at the looks since the last cut and the rest here; and the smell is worked out here over
     * all of it since the last cut, which is still in the context, so what the looks made of the smell meanwhile is
     * replaced. Nothing but a cut moves where the smell's working-out starts from: a view added with no cut
     * (`viewAdded`) is a look in this, or what left the front at the next cut would have the smell only of the work
     * since that view. Each feeding of the walkers, and each working-out, takes up
     * at the first span of the reader's that ends after where the last one stopped; the reader's last span is
     * part-filled when it is fed, so once it has grown it is fed again, a step more each time. `before`: the
     * thinking with nothing gone; `after`: as the cut leaves it. It is called after what leaves at the cut has been
     * learned, so those memories and entries are places, and their readings count.
     * A feeding that fails changes nothing and does not stop the cut: what it would have fed is fed at the next,
     * where it is still in the context, and what has left by then is counted as lost. A view at this cut then fails
     * (`view`), since there is no crowd fed to here to take it from.
     */
    async follow(before: Thinking, after: Thinking, stop: AbortSignal): Promise<void> {
      try {
        await fedLogged(before, after, true, stop);
        notFed = null;
      } catch (error) {
        if (stop.aborted) {
          throw error;
        }
        notFed = String(error);
        log.happened("the crowd was not fed", { error: notFed });
      }
    },

    /** the view at a cut, for what the thinker said it is doing (`thinking`: as the cut leaves it). Its memories
     * are those the crowd stands on most. The crowd was fed all the thinking up to here just before (`follow`), while
     * what leaves at the cut was still in the context; here it is given what the thinker said, set against the
     * memories, and its settling steps, and is kept as that leaves it. Where that feeding did not come about the view
     * fails: the cut is not made, and is made again, the feeding with it, when the run is carried on. What is asked
     * is whether the smell has been worked out up to here, not how far the walkers are fed: a look may have fed them
     * up to here already. (A working-out that already reached here, at a cut made again, serves: there is no work
     * after it to work out.) A view that fails once the crowd has settled leaves the crowd as it was before, as a look does */
    async view(thinking: Thinking, doing: string, stop: AbortSignal): Promise<ViewChosen> {
      const choose = async (): Promise<ViewChosen> => {
        const ask = await asked(thinking, doing, stop);
        const behind = crowd === null ? notFed !== null : crowd.worked?.to !== endOf(thinking);
        if (models.stateReader !== null && behind) {
          const how =
            notFed ??
            `its smell is worked out to block ${crowd?.worked?.to ?? 0}, and the thinking stands at ${endOf(thinking)}`;
          throw new Error(`the crowd was not fed up to this view, so there is nothing to take it from (${how})`);
        }
        return orAsItWas(() => {
          const stoodOn = takenFrom(ask, thinking, doing);
          return reading((db) => curateView(db, ask, inView(db, thinking), { ...o, crowd: stoodOn }));
        });
      };
      return log.during("choosing a view", { doing }, choose, ({ came }) => ({ came }));
    },

    /** a view added with no cut, for what the thinker said it is doing: read as a look is. The crowd is caught up to
     * here, given what the thinker said and settled, and the view is taken from it at a view's size. The smell is
     * not worked out, and where its working-out starts from stays at the last cut */
    async viewAdded(thinking: Thinking, doing: string, stop: AbortSignal): Promise<ViewChosen> {
      const choose = async (): Promise<ViewChosen> => {
        const ask = await asked(thinking, doing, stop);
        return lookedFrom(thinking, ask, doing, stop, (db, stoodOn) =>
          curateView(db, ask, inView(db, thinking), { ...o, crowd: stoodOn }),
        );
      };
      return log.during("choosing a view", { doing }, choose, ({ came }) => ({ came }));
    },

    smallLook: (thinking: Thinking, stop: AbortSignal): Promise<Look> =>
      log.during("a small look", {}, () => lookAround(thinking, stop), lookCameTo),

    /** what the cues of one reply bring: their words together, a line each */
    async cued(cues: readonly string[], thinking: Thinking, stop: AbortSignal): Promise<Look> {
      const look = async (): Promise<Look> => {
        const words = cues.join("\n");
        const ask = await asked(thinking, words, stop);
        return lookedFrom(thinking, ask, words, stop, (db, stoodOn) =>
          cuedLook(db, ask, inView(db, thinking), { ...o, crowd: stoodOn }),
        );
      };
      return log.during("looking for a cue", { cues }, look, lookCameTo);
    },

    /**
     * a `recall` answered. `firstLookAt`: the first look at a source, once one under way is done. A source whose
     * region is not learned has nothing in the store to walk from; what its look noted stands in for it. One that asks
     * for nothing is a small look around the thinker's state. By words it is read off the crowd, as a view is. By an
     * id it is a walk from the thing named, with nothing taken from the crowd; its words, where it has any, are put
     * into the crowd once the walk has answered it. One with nothing to walk from is answered by its words instead,
     * as a recall by words, and it is that recall which puts them in: they go in once either way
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
        return lookedFrom(thinking, ask, words, stop, (db, stoodOn) =>
          recallByWords(db, ask, inView(db, thinking), room, { ...o, crowd: stoodOn }, line),
        );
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
        // (where its words cannot be put into the crowd the recall fails, though the walk had answered it: what
        // was asked is done whole or not at all, and carried on it is asked again)
        await wordsPutIn(thinking, ask, stop);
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
