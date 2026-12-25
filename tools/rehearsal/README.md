# rehearsal

A rehearsal of `src/` with no spend: a real `src/` process, its real Docker containers, real store and real files, with
only the model providers replaced by a local server that answers from a script. It finds what breaks in the real process
(starting, a chat message going through, a pause, carrying on, a failure, a refusal, the starter leaving) without a paid
chat. A development tool, never part of a run.

## The files

- `standin.ts`: the stand-in providers, one HTTP server on `127.0.0.1`. It speaks OpenRouter's chat form, streamed;
  Anthropic's streamed Messages API; Ollama's `/api/embed` (1,024-long deterministic vectors); and the state reader's
  `/read`. It also answers `GET /health` and `GET /api/tags`, which a run asks before it starts. `src/`'s real drivers
  talk to it, so their request building, wire parsing, retries, refusal paths and call record are all exercised.
- `script.ts`: the script. Each request is told apart by what it carries (the tools offered, a notice's words, the
  system text: `partOf`) and answered with the simplest valid answer for its step.
  - The thinker works through a short line of real work in its container (reads, shell, a note, a write, a message to the
    speaker), its reasoning long enough that blocks are cut and regions learned at `src/`'s own sizes.
  - The speaker forwards the person's message and replies with the thinker's, and in its first turn looks around its own
    space (a shell's `pwd` and `ls`, a `read` of `~/chat`, a note, a `discuss` acknowledging the person's message).
  - Record keeps two learnings. Link links them by every kind the view gives it something for (`continues`, `append`,
    `echo`, `changed`, `changed_by`, `settles`, `differs`, `exception`, `other`). Reinforce's links make two groupings a
    region.
  - The dreamer, once told to act, does so in three looks: a fade, a forgetting, a link between memories, a memory of its
    own and a merge of two regions next to each other; then a memory of its own merged with a region; then a region
    deleted. The first merge takes the region the look started from.
  - Each reads its handles off the view it is sent, as a model would.
- `ran.ts`: what a run did, read from the run's own log, for the checks.
- `rehearse.ts`: the cases, headless, against a fresh folder; prints what each found and writes `report.json`.

## The stand-in's switches

`GET /control` shows the switches and what was asked of each part. `POST /control` sets them, for the next call(s):

- `{"slow": seconds}`: the next thinker call answers late; with `"part"`, the next call of that part, such as
  `"thinker-pause"`; with `"times"`, that many of its next calls. `{"release": true}` lets the slow answers out go.
- `{"cutter": "first"}`: the cutter proposes the first place rather than the latest, so closed blocks are small;
  `"latest"` puts it back.
- `{"fail": {"part", "status", "times"}}`: answered with that HTTP status. With `"retry_after_ms"`, on Claude's wire, the
  wait a busy answer asks. With `"as"`, another fault:
  - `drop`: the connection dropped before an answer;
  - on Claude's wire, `midstream` (an `overloaded_error` event after the stream began) and `cut` (the stream dropped
    after its first event);
  - on OpenRouter's, `error` (an error event part-way, its code the switch's status), `silent` (the stream begun, then
    keep-alive comments alone: a stuck host), `no choices`, `not json` (an error page) and `too long` (a 400 naming the
    model's maximum context length).
- `{"refuse": part}`: refused in its provider's shape (Claude's `stop_reason: "refusal"` with `stop_details`,
  OpenRouter's error with `metadata.error_type: "refusal"`).
- `{"dreamer": "act"}`: the dreamer acts, with `"up_to"` in that many of its three stages; `"rest"` puts it back to
  answering nothing. `dreamerStage` in the switches says how many have acted.
- `{"dreamer_answers": ["propose", "unreadable"]}`: how the dreamer answers the next questions for a proposal at an
  area's end, in turn: a proposal in JSON, or words that are no proposal; none left, `done`.
- `{"speaker_timeout": seconds}`: the speaker's waits carry that timeout.
- `{"clear": true}` takes off the slow, cutter, fail, refuse and timeout switches; `{"reset": true}` starts everything
  afresh, the thinker's place in its script included.

## The cases

Those marked * are about a wait, a retry or a timeout, or take minutes, and run only with `--slow-cases`.

- 1 a plain run; 2 carried on.
- 3* a pause while a call is in flight; 4* a part failing past its retries; 4b a background part failing at once; 4c*
  OpenRouter's stream faults.
- 5 a refusal, on the speaker and on the thinker; 5c* a background part refused twice, answered by the fallback model.
- 6 the starter going away.
- 8* a pause landing inside a checkpoint.
- 10 and 10b the dreamer's merges and its deletion, with regions learned and views drawn after each; 10c its proposal for
  a further pass.
- 9 what Record is shown against what the thinker was sent.
- From the run's files and store: 11 the groupings; 12 Link's kinds; 13 the dreamer's acts; 14 what followed the merges,
  with a walk through a grouping (the run records how each memory came, not the grouping passed through, so the curator's
  walks are replayed on the store from each of a view's roots); 15 the store whole at the end.
- 16* a dreamer's look beside the work, writing nothing between a cut's wait and its view; 17* the cutter in the
  background; 18b* a wait's timeout waking the speaker.
- 19 a chat begun with no speaker, in a folder of its own (`alone/`); 20 the same chat with the speaker switched on, then
  off.

## Running it

Docker must be running and the sandbox image built (`harness-thinker-sandbox:bun-1.4.5`, or the one
`HARNESS_SANDBOX_IMAGE` names; `docker build -t harness-thinker-sandbox:bun-1.4.5 docker/thinker-sandbox`).

    bun tools/rehearsal/rehearse.ts --out /tmp/rehearsal-1 [--port 18731] [--keep-containers] [--slow-cases] [--repo DIR]

- `--repo` runs another checkout's `src/` under the same cases, to compare the two.
- `--probe no-speaker` runs cases 19 and 20 alone.
- `--claude-dreamer` and `--speaker-on-plan` set the matching keys of the run's
  `config.toml`.

It starts the stand-in itself, lays out `run/` (a `config.toml`, a `chat.jsonl` with a first message) and `work/` (three
small files), and starts `bun --no-env-file src/run.ts run/` as the console does, with the provider addresses at the
stand-in and every key a dummy. At the end it removes the containers it made, by name (`--keep-containers` keeps them).

It exits 1 when any case fails, 2 on a bad `--out`; `report.json` says which case failed and what it found.

The stand-in alone, for a run started some other way:

    bun tools/rehearsal/standin.ts --port 18731 --log /tmp/standin.jsonl

and the run's environment:

    HARNESS_OPENROUTER_URL=http://127.0.0.1:18731/api/v1/chat/completions
    HARNESS_CLAUDE_URL=http://127.0.0.1:18731
    HARNESS_CLAUDE_CODE_URL=http://127.0.0.1:18731
    HARNESS_EMBED_URL=http://127.0.0.1:18731
    HARNESS_STATE_URL=http://127.0.0.1:18731
    OPENROUTER_API_KEY=rehearsal-dummy-key

The console starts a stand-in of its own for a chat that is not on live models (`tools/console/drive.ts`).
