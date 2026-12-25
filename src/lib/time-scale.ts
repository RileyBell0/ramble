/**
 * How long the run's timed waits really sleep, so that a rehearsal can be quick. The waits the run times itself
 * (the driver's ladder of waits between sends, `driver/driver.ts`; the speaker's wait's timeout) keep their
 * own seconds in everything said, recorded or shown to a model; only the time really slept goes through `realMs`.
 *
 * The rehearsal (`tools/rehearsal/rehearse.ts`) alone sets `HARNESS_REHEARSAL_TIME_SCALE`, a number above 0 and at
 * most 1 that each such sleep is multiplied by, so its cases about those waits need not sit through them. A run that has
 * it says so as it starts, in its start line (`config.ts`, `startedWith`).
 */

/** The environment's name for the scale. */
export const TIME_SCALE_ENV = "HARNESS_REHEARSAL_TIME_SCALE";

/** The scale an environment value gives: unset or empty, 1 (the waits as they are); else a number above 0, at most 1. */
export function timeScaleOf(value: string | undefined): number {
  if (value === undefined || value.trim() === "") {
    return 1;
  }
  const scale = Number(value);
  if (!(scale > 0 && scale <= 1)) {
    throw new Error(`${TIME_SCALE_ENV} must be a number above 0 and at most 1 (it is ${JSON.stringify(value)})`);
  }
  return scale;
}

/** This process's scale (1 in every run but a rehearsal's). */
export const TIME_SCALE = timeScaleOf(process.env[TIME_SCALE_ENV]);

/** The milliseconds a timed wait of `seconds` really sleeps. */
export const realMs = (seconds: number): number => seconds * 1000 * TIME_SCALE;
