# src: the harness

The harness: a thinker whose context is built from a memory store, a speaker that talks to the person, and background
work that learns what the thinker thought and tends the store. This page is the map of the code.

Its store is `store/schema.sql`: three tables, memories, entries and links, and beside them what is not the network (the
state readings, the vectors, the events, the steps).

## Running it

`bun src/run.ts <a run's folder>` starts a run, or carries one on from where it last stopped (`saved.json` there). The
console's New chat writes the folder's config and starts the run the same way, keeping the process's output in
`process.log`. Stopping is a pause: SIGINT or SIGTERM, or the process that started it going away (a model call under
way is let finish first, and the answers of steps of several requests are kept, `shared/answers-kept.ts`, so a step
stopped part-way asks nothing twice); carrying on is starting it again on the same folder, in the same containers.

The folder holds a `config.toml` (`config.ts`, whose header shows the file whole): `folder`, the folder the thinker
works in (the one key that must be given); `folders`, others its container mounts, each under `~/given` by its own name;
`time_zone`; `[thinker]`, `[speaker]` and `[others]`, each a model (and for the first two an effort), a chat
having a speaker only where `[speaker]` is there; `[shared]`, for a chat shared with other harnesses; `[memory]`, whether small looks
at memory are made between the thinker's views; and
`[claude]`, the steps run on a Claude model in place of `[others]` (`[claude.first_look]`,
`[claude.memory_summaries]`, `[claude.dreamer]`, each a model and an effort; a step `= false` under `[claude]` stays on
`[others]`). Left out, they are the defaults: the thinker on `deepseek/deepseek-v4.1-flash-1214` at high, no speaker (one with nothing said of it is on
`claude-opus-5-6` at medium), the other parts on `openai/gpt-6-luna`, but memory summaries on `claude-haiku-5-5` at high
and the dreamer's look on `claude-sonnet-5-6` at high. The thinker's and the others' models are on OpenRouter and may not
be Claude models; the speaker's is a Claude model, on an API key, or with `on_plan = true` under `[speaker]`
through Claude Code (`claude -p`), on the Claude plan it is signed in to (`claude auth login`). The config is checked as
the run starts: a key not known, a folder that is not there or is named twice, or the run's own folder inside a folder
the thinker reaches (it could change the store and the records) ends the run as failed, with the mistakes named. A run
that starts says its models, folders and zone in one line, and writes them in its log.

What a run needs from its environment, each checked as it starts, before anything is made, and said in one line where it
is missing: Docker running with the sandbox image built (`harness-thinker-sandbox:bun-1.4.5`, or
`HARNESS_SANDBOX_IMAGE`; `docker build -t <image> docker/thinker-sandbox`); `OPENROUTER_API_KEY`; the embedder,
`HARNESS_EMBED_URL` (an Ollama server holding `qwen3-embedding:0.6b`); and the state reader, `HARNESS_STATE_URL`
(`tools/state-reader/`). The Claude calls, the speaker's and those of the `[claude]` steps, go to the address
in `HARNESS_CLAUDE_URL`: a run started from the console is given the console's own, which keeps all its runs together to so
many calls at once and holds the keys (`tools/console/claude-calls.ts`). With none set they go straight to Anthropic, on the
process's own `ANTHROPIC_API_KEY`. `HARNESS_OPENROUTER_URL` sends the OpenRouter calls elsewhere (the stand-in models' server uses it), and
`HARNESS_CLAUDE_CODE_URL` does the same for Claude Code. `HARNESS_REHEARSAL_TIME_SCALE`, set by the rehearsal alone
(`lib/time-scale.ts`), makes the run's timed waits (the waits between tries, the speaker's wait's timeout) sleep that
share of their seconds; a run with it says so in its start line and its log.

## The three loops

Wired in `start.ts`, and run at once in one process:

- the **thinker** (`thinker/thinker.ts`) thinks in one stream of calls, closes blocks where the cutter says it may, asks
  memory for views, and cuts old regions out at a checkpoint;
- the **speaker** (`speaker/speaker.ts`) is the one that deals with the person, one turn at a time;
- the **work** (`work/work.ts`) follows the thinker's context and decides what to run behind it: a first look at each
  new source, the learning of each region once the thinker has thought past it, the summary that stands in front of a
  region once it is cut, and a dreamer's look, begun beside the rest and not awaited, each time four more regions
  have left the recent history (the region last cut and the five before it).

They pass each other messages over channels (`lib/channel.ts`); at a cut the thinker also asks the background work directly. `start.ts` owns the stop: when
one loop ends for any reason, all three stop, and `run.ts` writes why.

The words for a unit of work: a **block** is a stretch of the thinker's calls, closed after the fact; a **region** is
closed blocks taken together until they reach 8,000 characters, learned as one and cut as one; a **cut** takes the
oldest learned regions out of the thinker's context, and a **checkpoint** is the steps around it (the pause, the
clean-up, the wait for learning, the cut, the new view); a **stretch** is a run of regions' memories shown together as
one `<stretch>`; a **turn** is one go of the speaker; a **first look** is what is run on a source the first time it is
met.

## Folders

- `thinker/`, `speaker/`, `work/`: one folder per loop (the loop, what it holds, its request, its tools).
  `thinker/room.ts` holds how room is made in the thinker's context, and `thinker/dividing.ts` the two small reads that
  decide a cut (the cutter, and the hold read: which regions may go); `speaker/speaker.ts` also says how large the
  speaker's conversation may grow before its oldest turns are let go, and `speaker/summary.ts` makes the summary of
  them. `work/` also holds the first look (`first-look/`: the read, its check, and what both are shown) and the front
  summary (`front-summary.ts`).
- `learning/`: what is done to one region, a file to each step, in the order `learn-region.ts` runs them: the jotting
  call (`jotting.ts`); the filing step (`file.ts`, finding the words it quotes with `placing.ts`), whose entries and
  offshoots (`filed.ts`) every step after reads; Link (`link.ts`) beside Reinforce (`reinforce.ts`); `resolve.ts`,
  which turns what they said into the rows to make (`plan.ts`) and is the one place a handle becomes something in the
  store; the memory summaries (`summarise.ts`, and `read-summary.ts`, the call); and the write (`write-plan.ts`, with
  `smells.ts`, what mattered, `spots.ts`, where the words a first look copied stand, and `readings.ts`, what the state
  reader read). `shown.ts` is what the steps are shown, and `create-learning.ts` learning as the run has it. A region begins once the one before it is
  filed, and each is written whole and in order.
- `curator/`: the thinker's memory view, a recall and the recent history, as plain functions over the store, the
  embedder and the state reader; no language model chooses (`curator.ts` wires the pieces; `roots.ts`, `walks.ts`,
  `rank.ts`, `fit.ts` and `groups.ts` are the stages). A view, a recall by words and the looks between views
  (`looks.ts`) take their memories from the crowd; a recall by id, a dreamer's area and a run with no state reader go by
  roots and walks. `crowd.ts` is the crowd and one step of it, `crowd-feed.ts` catches it up on the thinker's work
  before each of those, and at a cut works the smell out again over the whole stretch, on a thread of its own
  (`crowd-thread.ts`, `crowd-feeder.ts`) with the scoring shared across more (`crowd-scoring.ts`, `crowd-scorer.ts`,
  `likeness.ts`), and `crowd-saved.ts` is the crowd as a run saves it.
- `dreamer/`: a look over what learning touched, tending memories in areas, rooted in the regions' own memories and
  looked at together (`dream.ts`; the curator makes each area, `curator/area.ts`, on a thread of its own,
  `area-worker.ts`; `tools/` a file for each tool; `handles.ts` what each M1, E1 and N1 names; `pending.ts` an area's
  calls, each said yes or no as it is made and all landed in one go, a call on what another area of the look has acted
  on since dropped; `changes/` every change a look can make to the store, by what it is made to; `writer.ts` what it writes with;
  `looked-over.ts` a memory marked as looked over; `marks.ts` where the next look starts).
- `chat/`: the chat with the person (`chat.jsonl`) and each side's `~/chat` and `~/internal_chat` files.
- `log/`: the run's log, `log.sqlite` in its folder: what each part was doing, what happened, and every model call
  (`log.ts` says how a part uses it). Every part writes to it.
- `container/`: each side's Docker container (`container.ts` sets it up, `connection.ts` talks to it), where its ordinary tools run (`tools/`, a file each, through a
  small child process inside it, `child.ts`) and its notes are written; each side works there as a user of its own,
  with `sudo`.
- `shared/`: what the loops and parts hold in common: messages, the state readings (`state-readings.ts`), the loop a
  small model's look runs in (`look.ts`; `summary-look.ts` asks one for a summary), and the tools both sides have
  (`tools/`). `context/` is the thinker's context as data (`types.ts`), made ready to draw (`prepare.ts`: each memory
  and entry against the last version of it seen, drawn or pointed at) and drawn, in the one form every part is shown.
- `store/`: the SQLite store (`store.ts`), the rules every reader takes for what its rows mean (`rules.ts`: what kind
  of memory a row is, what is forgotten, what is out of the dreamer's sight), and a memory read from it with everything
  it holds (`read-memory.ts`), for `shared/context/` to draw.
- `driver/`: the one place that knows which model a part talks to: Claude (`claude.ts`) or, for
  the speaker, through Claude Code on a Claude plan (`claude-code.ts`), OpenRouter
  (`openrouter.ts`), what a refusal or a failure does, and every wait and try again (`driver.ts`), prices (`prices.ts`),
  and the embedder (`embed.ts`) and state reader (`state-reader.ts`).
- `lib/`: plumbing with no harness logic (`channel.ts`, `watch.ts`, `ended.ts`, `kept.ts`, `wording.ts`, and so on).

Each part's starting instructions are in its `instructions/` and the texts filled in on each call in its `prompts/`
(`curator/`, `driver/` and `shared/tools/` keep prompts only). Both are read fresh on every call.

Files at the root:

- `run.ts`: the entry point; reads the config, checks the environment, starts, and writes how it ended (`ended.json`).
- `start.ts`: opens what the parts share, creates the parts, runs their loops, and saves where each got to.
- `models.ts`: every model a run asks, made from its config.
- `saved.ts`: what a run saves to carry on (`saved.json`, and the crowd beside it in `crowd.bin`).
- `config.ts`: reads and checks `config.toml`.

## Where the order of steps is written

- Making room, and a cut: `thinker/room.ts` (`settleWith`, `cut`).
- Learning one region: `learning/learn-region.ts`.
- One curation: `curator/view.ts` (`choose`).
- The crowd fed at a cut, and caught up and settled before a view or a look: `curator/curator.ts` (`follow`, `view`,
  `lookedFrom`).
- The background work, and when each piece of it is due: `work/work.ts`.
- A dreamer's look: `dreamer/dream.ts`.

## What a run leaves in its folder

`start.ts` lists it at its head. Besides that: `ended.json`, how it last ended (absent while it goes), and `process.log`
where a console started the run. What it did, each start and stop included, is in the log.

## Imports

The shared folders (`shared/`, `lib/`, `store/`, `driver/`) are meant to import no part. A part
mostly imports only itself and the shared folders, and the files at the root wire the parts together, but that is a
habit, not a rule: a part imports another where it makes sense (the dreamer gathers its areas with the curator's
roots, walks and ranking). Tests for `src/` are in `tests/src/`.
