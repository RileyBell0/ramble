/**
 * The folder the thinker and the speaker share, read and write, the same files for both at once: its name, both on disk
 * (`<run>/<name>/`, beside `thinker/` and `speaker/`) and as each meets it in its home (`SHARED_HOME`). The one place the name is
 * kept, everything else reading it here. A module of its own, with no import, so the console's page may read it too
 * (`paths.ts` gives it on for the rest).
 */
export const SHARED = "collab";

/** The shared folder as every tool takes it and every step is shown it: the prefix of a path in it. */
export const SHARED_HOME = `~/${SHARED}`;
