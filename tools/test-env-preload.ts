/**
 * Every test, and every process a test starts that inherits its environment, runs with no paid key: neither Anthropic
 * key, nor OpenRouter's, nor OpenAI's, and with no service's address. A test that slipped into a live call would pay on
 * a key, unseen; without one it fails, unpaid. The tests run on fakes: none may reach a provider, or need one.
 */
import { join } from "node:path";
import { machineTimeZone, setTimeZone } from "../src/lib/zone.ts";

// git as the tests' own, not the machine's: the configuration in tests/gitconfig in place of the developer's and the
// system's (nothing in the background, a fixed identity), for every git a test or its children start: a commit's
// background maintenance would otherwise race a test that reads the repository it made
process.env.GIT_CONFIG_GLOBAL = join(import.meta.dir, "..", "tests", "gitconfig");
process.env.GIT_CONFIG_NOSYSTEM = "1";
// every paid key the code may read, so that no single guard is all that stands between a test and a paid call
for (const name of [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_API_KEY_2",
  "ANTHROPIC_AUTH_TOKEN",
  "OPENROUTER_API_KEY",
  "OPENAI_API_KEY",
]) {
  Reflect.deleteProperty(process.env, name);
}
// the server addresses a machine gives a run (the state reader's, the embedder's, the local route's): without them no
// test depends on this machine's network or reaches a server on it. A test that wants one sets it for its own child,
// answered by a fake
for (const name of ["HARNESS_CLAUDE_URL", "HARNESS_EMBED_URL", "HARNESS_STATE_URL", "HARNESS_LOCAL_URL"]) {
  Reflect.deleteProperty(process.env, name);
}

// the whole suite is one run in one time zone, UTC, whatever zone the machine is in or `TZ` names: the run's zone, for
// every day and time the code forms (`src/lib/zone.ts`), and the process's too, since many fixtures build their
// instants with `Date`'s local constructor and their expected text in UTC (bun test's own default, which a `TZ` given to
// the suite would otherwise move). A test of another zone sets its own and puts these back (`setTimeZone` gives the
// one it replaced); a process a test starts inherits `TZ`
process.env.TZ = "Etc/UTC";
setTimeZone(machineTimeZone());
