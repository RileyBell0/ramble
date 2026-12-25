/**
 * The three ways a run ends (`src/lib/ended.ts`): a pause as asked exits 0 with why it was asked; a refusal exits 3
 * naming the part and what the provider said; a failure exits 1 naming the part and the error. A failure wins over a
 * refusal, a refusal over a pause.
 */
import { expect, test } from "bun:test";
import { type Ended, endedOn, endLine, runEnd, runFailed } from "../../src/lib/ended.ts";

const stopped: Ended = { why: "stopped" };
const refusal = (said: string): Error => Object.assign(new Error(said), { name: "Refused" });

test("an error a loop ends on is a refusal by its name, anything else a failure", () => {
  expect(endedOn(refusal("reasoning_extraction"))).toEqual({ why: "refused", said: "reasoning_extraction" });
  const boom = new Error("boom");
  expect(endedOn(boom)).toEqual({ why: "failed", error: boom });
});

test("a pause as asked: exit 0, with why it was asked", () => {
  const end = runEnd({ thinker: stopped, speaker: stopped, work: stopped }, "SIGTERM was sent");
  expect(end).toEqual({ how: "paused as asked", by: null, why: "SIGTERM was sent", exit: 0 });
  expect(endLine(end)).toBe("paused as asked: SIGTERM was sent");
});

test("a refusal: exit 3, naming the part and the provider's words", () => {
  const end = runEnd({ thinker: stopped, speaker: endedOn(refusal("moderation")), work: stopped }, "unused");
  expect(end).toEqual({ how: "paused on a refusal", by: "speaker", why: "moderation", exit: 3 });
  expect(endLine(end)).toBe("paused on a refusal (speaker): moderation");
});

test("a failure: exit 1, naming the part and the error", () => {
  const end = runEnd({ thinker: stopped, work: endedOn(new Error("still busy after 3 waits")) }, "unused");
  expect(end).toEqual({ how: "failed", by: "work", why: "still busy after 3 waits", exit: 1 });
  expect(endLine(end)).toBe("failed (work): still busy after 3 waits");
});

test("a failure wins over a refusal, and a refusal over a pause, whatever order the parts ended in", () => {
  const refused = endedOn(refusal("moderation"));
  const failed = endedOn(new Error("boom"));
  expect(runEnd({ thinker: refused, work: failed, speaker: stopped }, "x")).toMatchObject({
    how: "failed",
    by: "work",
  });
  expect(runEnd({ work: failed, thinker: refused }, "x")).toMatchObject({ how: "failed", by: "work" });
  expect(runEnd({ speaker: stopped, thinker: refused }, "x")).toMatchObject({ how: "paused on a refusal" });
});

test("a run that could not start, or failed outside its parts: exit 1, no part named", () => {
  const end = runFailed(new Error("Cannot connect to the Docker daemon"));
  expect(end).toEqual({ how: "failed", by: null, why: "Cannot connect to the Docker daemon", exit: 1 });
  expect(endLine(end)).toBe("failed: Cannot connect to the Docker daemon");
  expect(runFailed("not an error").why).toBe("not an error");
});
