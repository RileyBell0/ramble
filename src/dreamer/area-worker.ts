/**
 * The thread an area of the dreamer's is made in (`areas.ts`). Making one is some seconds of unbroken work on a large
 * store, and the thinker and the speaker would stand still for it. It reads the store's file through a connection of
 * its own; what is asked is where to start from, and what is answered is the area.
 */

import { type Area, type AreaFrom, areaFrom } from "../curator/area.ts";
import { countTokens } from "../lib/tokens.ts";
import { openToReadBeside } from "../store/store.ts";

export type Asked = Readonly<{ path: string; from: AreaFrom }>;

declare const self: Worker;

self.onmessage = ({ data: { path, from } }: MessageEvent<Asked>) => {
  const db = openToReadBeside(path);
  const area: Area = areaFrom(db, from, countTokens);
  db.close();
  self.postMessage(area);
};
