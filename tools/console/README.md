# The console

A page for running a chat and seeing how the harness works: `bun run console`, then
<http://localhost:8775>. `--runs FOLDER` shows the chats of another folder (`runs/` at the top of the repository when not given), `--port`
another port, and `--dev` makes the page again as its files change.

A chat is a folder: `chat.json` (its name, and whether its models are stand-ins) and `run/`, the run itself. What the
page shows is read from the run's own files: its log (`log.sqlite` and `calls/`), its chats, and its store, which is
copied before it is opened. Nothing is kept twice, so the page can be stopped and started at any time; a chat it runs is
paused first.

- `server.ts`: what the page asks for, and what it can do.
- `runs.ts`: a chat's log and messages, read. `memory.ts`: its memory, now or at any time before, and all it has
  ever held (`history`), which the map follows the slider through.
- `status.ts`: what each part is doing, what is queued and for what, the runs of learning, first looks and the dreamer,
  and the thinker's context by its regions. What is still to do is read from the save, by the harness's own rules.
- `came.ts`: what the looks at memory brought and what they began from, for the map.
- `sent-parts.ts`: what a request to a model is made of, for the bar and the list of what each step saw.
- `summaries.ts`, `summary.md`: a short account of any one of those parts, asked of Claude Haiku when its
  button is pressed, and kept beside the chat (`summaries.jsonl`). Not offered on a stand-in chat.
- `numbered.ts`: what the numbers in a call (M14, E532) stand for where the harness did not log it; it logs them as they
  are given and freed (`src/log/numbers.ts`), which `runs.ts` reads.
- `memory-parts.ts`: memories read back from the text a model was sent, for `page/memories.tsx` to draw as cards.
- `claude-calls.ts`: every Claude call on an API key, the runs' and the console's own, passed on to Anthropic: so many at once
  over all of them, the speaker's first. It alone holds the keys (`ANTHROPIC_API_KEY`, and `ANTHROPIC_API_KEY_2` for when the
  first's credit runs out), so they are set where the console is started.
- `files.ts`: the files in the thinker's and the speaker's containers, read.
- `drive.ts`: a chat started, carried on, paused and changed, one at a time. A live one starts only once the exact words
  that say what it runs on have been agreed to; one on stand-ins is given no key.
- `types.ts`: what passes between the server and the page.
- `page/`: the page, a file for each place, on React. `data.ts` reads from the server and keeps where the page stands in
  its address; `steps.tsx` draws what any part did, from the names the log gives things. The memory's map is `map.tsx`, laid out by
  `atlas.ts`, with what each kind of thing looks like in `map-look.ts`; the cloud round what is lit is `cloud.tsx`, its shape made in `cloud-shape.ts`.
