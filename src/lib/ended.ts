/**
 * Why a loop ended: asked to stop; the provider refused its request (`refused`, with what the provider said: the run
 * pauses on it, and carried on makes the step again; the refused request is on the run's record of calls, marked);
 * or it could not go on.
 */
export type Ended = { why: "stopped" } | { why: "refused"; said: string } | { why: "failed"; error: unknown };

/**
 * How a loop ended on an error: a refusal (the driver's `RefusedError`, told by its name: a loop knows no driver) is
 * a pause of its own kind, since the run can be carried on from it; anything else is a failure.
 */
export function endedOn(error: unknown): Ended {
  return error instanceof Error && error.name === "Refused"
    ? { why: "refused", said: error.message }
    : { why: "failed", error };
}

/**
 * How a run ended, as it is written down for whoever reads the run's folder (`ended.json`) and as its process exits:
 * three endings, each with its own exit code and a written reason. `by`: the part that ended it, where one did;
 * `why`: in plain words, what the provider said for a refusal, the error for a failure, who asked for a pause.
 */
export type RunEnd = Readonly<{
  how: "paused as asked" | "paused on a refusal" | "failed";
  by: string | null;
  why: string;
  exit: number;
}>;

/** The exit code of each ending: a pause as asked 0, a failure 1, a refusal 3. */
const EXITS: Readonly<Record<RunEnd["how"], number>> = { "paused as asked": 0, failed: 1, "paused on a refusal": 3 };

/** An error in a line: its message, else itself as text. */
const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * A run's ending from how each of its parts ended (the first to end stops the rest, which then end `stopped`): a
 * failure before a refusal, a refusal before a pause; `asked`, why it was paused where no part ended it.
 */
export function runEnd(parts: Readonly<Record<string, Ended>>, asked: string): RunEnd {
  const ends = Object.entries(parts);
  const failed = ends.find(([, ended]) => ended.why === "failed");
  if (failed?.[1].why === "failed") {
    return { how: "failed", by: failed[0], why: said(failed[1].error), exit: EXITS.failed };
  }
  const refused = ends.find(([, ended]) => ended.why === "refused");
  if (refused?.[1].why === "refused") {
    const how = "paused on a refusal";
    return { how, by: refused[0], why: refused[1].said, exit: EXITS[how] };
  }
  return { how: "paused as asked", by: null, why: asked, exit: EXITS["paused as asked"] };
}

/** A run that could not start, or failed outside its parts. */
export function runFailed(error: unknown): RunEnd {
  return { how: "failed", by: null, why: said(error), exit: EXITS.failed };
}

/** An ending in one line. */
export function endLine(end: RunEnd): string {
  return `${end.how}${end.by === null ? "" : ` (${end.by})`}: ${end.why}`;
}
