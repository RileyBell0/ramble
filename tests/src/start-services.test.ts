/**
 * A run does not start without its embedder and its state reader (`src/run.ts`, `embedderFault`, `stateReaderFault`):
 * an address unset is said, with the variable to set. Nothing is asked of any address here.
 */
import { expect, test } from "bun:test";
import { embedderFault } from "../../src/driver/embed.ts";
import { stateReaderFault } from "../../src/driver/state-reader.ts";

test("with neither address set, each service says it is missing and what to set", async () => {
  expect(await embedderFault({})).toContain("needs an embedder, and none is set: set HARNESS_EMBED_URL");
  expect(await stateReaderFault({})).toBe(
    "a live run with memory needs a state reader, and none is set: set HARNESS_STATE_URL to a state reader that answers (the service: tools/state-reader/README.md)",
  );
});
