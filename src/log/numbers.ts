/**
 * What the numbers in a context stand for, logged as they change. A model is shown a memory as M14 and an entry as
 * E532; a number belongs to its own context alone, and is given to something else once a thing has left it. So which
 * one was meant is known only from what was in use at the time.
 */

import type { Context } from "../shared/context/types.ts";
import { logFor } from "./log.ts";

/** By number (M14, E532), the store's id of what it stands for. */
export type Numbers = ReadonlyMap<string, string>;

/** The numbers a context has given and not freed. */
export const numbersIn = ({ memories, entries }: Context["ids"]): Numbers =>
  new Map([
    ...[...memories].map(([id, number]) => [`M${number}`, id] as const),
    ...[...entries].map(([id, number]) => [`E${number}`, id] as const),
  ]);

/** For one context: told its numbers whenever it is shown, it logs those given and freed since. The first time it logs
 * them all (`afresh`), so nothing logged before is needed to read what follows. */
export function numbersLog(who: string): (now: Numbers) => void {
  const log = logFor(who);
  let had: Numbers | null = null;
  return (now) => {
    const before = had ?? new Map();
    const given = [...now].filter(([number, id]) => before.get(number) !== id);
    const freed = [...before.keys()].filter((number) => !now.has(number));
    if (had === null || given.length > 0 || freed.length > 0) {
      log.happened("its numbers", { afresh: had === null, given: Object.fromEntries(given), freed });
    }
    had = new Map(now);
  };
}
