/**
 * What a run saves, to carry on from: what each part says of where it stands (its own `state`), written as the run goes
 * and whole at each stop (`saved.json` in the run's folder). A stop part-way through a step leaves the save as the step
 * before left it, and the step is made again.
 *
 * The curator's crowd is saved beside it, in a file of its own (`crowd.bin`; `curator/crowd-saved.ts`), since its
 * arrays are too many numbers for the save's JSON. The two are taken at the same moment, and the save is written
 * first and the crowd only where it has changed since it was last written. So the crowd in its file is the one that
 * goes with the save, or, where a stop came between the two writes, an older one: it has then been fed no more of
 * the thinker's work than the save holds (less, or as much but from before it was last settled for a view), and the
 * run carried on feeds it what is still in the context and passes over what has left. It is never fed the same work
 * twice.
 */

import { existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { freshMessages, type SavedMessages } from "./chat/messages.ts";
import type { Config } from "./config.ts";
import { type CrowdSaved, crowdBytes } from "./curator/crowd-saved.ts";
import type { SavedLearning } from "./learning/create-learning.ts";
import { plain, unplain } from "./lib/kept.ts";
import type { SpeakerContext } from "./speaker/context.ts";
import { freshSpeaker } from "./speaker/speaker.ts";
import { freshThinker, type SavedThinker } from "./thinker/create-thinker.ts";
import { freshWork, type Working } from "./work/work.ts";

export type Saved = Readonly<{
  messages: SavedMessages;
  thinker: SavedThinker;
  /** kept as it was through a run with no speaker, for one switched on again */
  speaker: SpeakerContext;
  learning: SavedLearning;
  background: Working;
}>;

export const saveFileIn = (run: string): string => join(run, "saved.json");

const crowdFileIn = (run: string): string => join(run, "crowd.bin");

/** The bytes of the crowd a run saved (null: it saved none, or the file cannot be read, which is said). */
export function crowdSavedIn(run: string): Uint8Array | null {
  const file = crowdFileIn(run);
  try {
    return existsSync(file) ? readFileSync(file) : null;
  } catch (error) {
    console.error(`the run's saved crowd could not be read: ${String(error)}`);
    return null;
  }
}

/** A run's start. `firstRegion`: the number its first region gets, the next after the store's last. */
export const freshSaved = (config: Config, firstRegion: number): Saved => ({
  messages: freshMessages(config.withSpeaker),
  thinker: freshThinker(firstRegion, Temporal.Now.instant(), config.memory.smallLooks),
  speaker: freshSpeaker(),
  learning: [],
  background: freshWork,
});

/** A save read back (its times, maps and sets whole again). */
export function savedFrom(kept: unknown): Saved {
  return unplain(kept) as Saved; // cast: as `writeSaved` wrote it
}

/** A save as it is written. */
export const savedText = (saved: Saved): string => JSON.stringify(plain(saved));

/** A file written whole, then put in place: a stop part-way leaves the last one as it was. */
async function writeWhole(file: string, holds: string | Uint8Array): Promise<void> {
  const side = `${file}.new`;
  const handle = await open(side, "w");
  try {
    await handle.writeFile(holds);
    await handle.sync();
  } finally {
    await handle.close();
  }
  renameSync(side, file);
}

type Taken = Readonly<{ saved: Saved; crowd: CrowdSaved | null }>;

/**
 * The run's save. `due` says something changed: the save is written soon after, one write at a time, the latest state
 * each time. `begin` gives it where the state is taken from, once every part is there; `end` makes the last one.
 */
export function openSaves(run: string) {
  const file = saveFileIn(run);
  const crowdFile = crowdFileIn(run);
  let take: (() => Taken) | null = null;
  /** the crowd its file holds, as far as is known here (undefined: not known, as when a run begins, so the first save
   * writes it or, where the run has none, takes the file away: a file the curator did not take up is not left to be
   * tried again) */
  let crowdOnFile: CrowdSaved | null | undefined;
  /** the save, then the crowd where its file does not hold this one. A crowd that cannot be written is said and
   * leaves its file as it was, an older crowd than the save's; the next save tries again */
  const writeBoth = async ({ saved, crowd }: Taken): Promise<void> => {
    await writeWhole(file, savedText(saved));
    if (crowd === crowdOnFile) {
      return;
    }
    try {
      if (crowd === null) {
        rmSync(crowdFile, { force: true });
      } else {
        await writeWhole(crowdFile, crowdBytes(crowd));
      }
      crowdOnFile = crowd;
    } catch (error) {
      console.error(`the run's crowd could not be saved: ${String(error)}`);
    }
  };
  let changed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let writing: Promise<void> | null = null;
  const soon = (): void => {
    if (changed && take !== null && timer === null && writing === null) {
      timer = setTimeout(write, 0);
    }
  };
  const write = (): void => {
    timer = null;
    if (take === null) {
      return;
    }
    changed = false;
    writing = writeBoth(take())
      // (a save that could not be written is said; the run goes on, and the next change tries again)
      .catch((error: unknown) => console.error(`the run's state could not be saved as it goes: ${String(error)}`))
      .finally(() => {
        writing = null;
        soon();
      });
  };
  return {
    due(): void {
      changed = true;
      soon();
    },
    /** `crowd`: the curator's crowd as it stands */
    begin(from: () => Saved, crowd: () => CrowdSaved | null): void {
      take = () => ({ saved: from(), crowd: crowd() });
      soon();
    },
    async end(): Promise<void> {
      const last = take;
      take = null;
      if (timer !== null) {
        clearTimeout(timer);
      }
      await writing;
      if (last !== null) {
        await writeBoth(last());
      }
    },
  };
}
