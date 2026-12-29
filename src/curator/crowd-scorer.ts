/**
 * A scoring thread (`crowd-scoring.ts`): given what the threads share, it takes runs of readings whenever a state is
 * being scored, and sleeps between, until it is told to leave.
 */

import { type Shared, scoreUntilLeft } from "./crowd-scoring.ts";

declare const self: Worker;

self.onmessage = ({ data }: MessageEvent<Shared>) => {
  scoreUntilLeft(data);
};
