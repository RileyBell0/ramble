/**
 * What a run saves, to carry on from: what each part says of where it stands (its own `state`), written as the run goes
 * and whole at each stop (`saved.json` in the run's folder). A stop part-way through a step leaves the save as the step
 * before left it, and the step is made again.
 */

import { renameSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { freshMessages, type SavedMessages } from "./chat/messages.ts";
import type { Config } from "./config.ts";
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

/** The save written whole, then put in place: a stop part-way leaves the last save as it was. */
async function writeSaved(file: string, saved: Saved): Promise<void> {
  const side = `${file}.new`;
  const handle = await open(side, "w");
  try {
    await handle.writeFile(savedText(saved));
    await handle.sync();
  } finally {
    await handle.close();
  }
  renameSync(side, file);
}

/**
 * The run's save. `due` says something changed: the save is written soon after, one write at a time, the latest state
 * each time. `begin` gives it where the state is taken from, once every part is there; `end` makes the last one.
 */
export function openSaves(run: string) {
  const file = saveFileIn(run);
  let take: (() => Saved) | null = null;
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
    writing = writeSaved(file, take())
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
    begin(from: () => Saved): void {
      take = from;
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
        await writeSaved(file, last());
      }
    },
  };
}
