/**
 * A region to learn, and everything learning's steps said of it: what the pipeline (`learn-region.ts`)
 * passes from its steps to `resolve`.
 */

import type { FirstLook } from "../shared/work-steps.ts";
import type { Filed } from "./filed.ts";
import type { Linked } from "./link.ts";
import type { SourceMet } from "./met.ts";
import type { Reinforced } from "./reinforce.ts";
import type { RegionView } from "./shown.ts";

/** A region to learn. */
export type Region = Readonly<{
  /** the id its memory will have */
  id: string;
  /** which region it is, given as it was drawn */
  number: number;
  /** the blocks of the thinker's work it is made of */
  firstBlock: number;
  lastBlock: number;
  started: Temporal.Instant;
  ended: Temporal.Instant | null;
  /** what its steps are shown, and its work as text */
  view: RegionView;
  working: string;
  /** the memories in sight as recent history, by id */
  recent: ReadonlySet<string>;
  /** the sources its work met, and the first looks made of them */
  sources: readonly SourceMet[];
  looks: readonly FirstLook[];
}>;

/** Everything the steps said of a region, as they said it: nothing decided yet. */
export type Learned = Readonly<{
  region: Region;
  filed: Filed;
  linked: readonly Linked[];
  reinforced: Reinforced;
}>;
