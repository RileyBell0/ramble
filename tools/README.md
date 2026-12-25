# tools

Helpers for running the harness and working on it; not part of the harness itself. They may import `src/`. Each is run
from the repository root as `bun tools/<name>.ts ...`, unless its entry says otherwise. Their tests are in
`tests/tools/`. Each entry says whether the tool **pays** (makes model calls that cost money) and what it **writes**.

## Running a chat
- `console/`: the console (`bun run console`): a page for running a chat and seeing what its thinker, speaker, learning
  and dreamer did, its memory in a list and on a map, its timeline, its model calls and its containers' files.
  **Pays:** a chat on live models does, and so does a summary asked for on its page. **Writes** each chat's folder,
  under `runs/`. Its README says more.
- `rehearsal/`: a real run (its containers, store and files) walked through its cases, with only the model providers
  stood in for by a local server that answers from a script. It exits 1 when any case fails.
  `bun tools/rehearsal/rehearse.ts --out DIR`. **Pays** nothing; **writes** only `--out` and the containers it makes,
  which it removes at the end. Its README says more.

## Services a live run uses
- `state-reader/`: the service that reads a text with a language model kept loaded and gives back the model's inner
  state over named parts of it. Python, and a small C++ reader built inside a llama.cpp tree, for a machine with a
  graphics card; the harness reaches it at `HARNESS_STATE_URL`. Its README says how to set it up. **Pays** nothing;
  **keeps** nothing of a text.

## The tests' own setup
Both are preloaded for every test (`bunfig.toml`), and are not commands.
- `test-env-preload.ts`: no paid key and no service's address, so no test reaches a provider or
  pays; and one time zone and one git configuration for all of them.
- `test-temp-preload.ts`: one temp folder for the test process (`TMPDIR`), removed when it ends; one left by a run that
  was killed is swept by a later run, once a day old.
