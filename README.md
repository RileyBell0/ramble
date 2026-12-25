# Ramble

Memory kept outside a model. One model, the thinker, does long work in one unbroken stream. No context holds a long
stream, so its oldest parts are let go as it goes on. What the thinker came to understand in them is written down first, in
a store of memories, and the memories that bear on what it is doing now are put back in front of it.

## The parts

- **The speaker** is optional, and off unless you turn it on: a stronger model at the front (a Claude model) that
  replies quickly, passes work on to the thinker, and brings back what it finds. Without one you talk to the thinker
  itself.
- **The thinker** does the work, in a Docker container, with ordinary tools (read, search, edit, shell) and a few of its own:
  `recall` asks memory for more, `note` keeps a note. Its reasoning has to be visible, since memory is made from it; the
  default is a DeepSeek model.
- **Learning** takes a finished stretch of the thinker's work (a region) and writes down what was understood in it, as entries,
  each filed into the memories it belongs to and linked to the entries and memories it bears on.
- **The curator** is code, not a model. It chooses which memories the thinker is shown, by what they mean, by the state the
  thinker is in, and by walking the links between them.
- **The dreamer** goes back over older memories in the background and tidies them: merges, shortens, links, forgets.
- **The store** is one SQLite file a chat: memories, entries, and the links between them.

`src/README.md` is a map of the code. `tools/README.md` lists what is beside it.

## Trying it, with nothing spent

You need [Bun](https://bun.sh) 1.4.5 or later, and Docker running.

```sh
bun install
docker build -t harness-thinker-sandbox:bun-1.4.5 docker/thinker-sandbox
bun run console
```

Open <http://localhost:8775>, choose a folder, and start a chat. New chats are on stand-in models unless you choose
otherwise: made-up answers from a local script, which show every part working and cost nothing.

## Running it on real models

**You need a graphics card with about 8 GB of memory** to run the state reader (below). It can be in this computer or in another
one on your network. A live chat does not start without it.

A live chat **spends money, with no limit of its own**: the console names every model it will use and asks before it starts.
It needs:

| what | how it is found |
|---|---|
| an OpenRouter key, for the thinker and most other parts | `OPENROUTER_API_KEY` |
| an Anthropic key, for the speaker, the dreamer and memory summaries (the speaker can use Claude Code on a Claude plan instead) | `ANTHROPIC_API_KEY`, set where you start the console |
| an embedding model, on an Ollama server holding `qwen3-embedding:0.6b` | `HARNESS_EMBED_URL` |
| the state reader, on a machine with a graphics card of about 8 GB | `HARNESS_STATE_URL` (`tools/state-reader/README.md`) |

### The two local models

Neither is called through a paid API: you run both yourself.

**The embedder** turns memories' summaries and what the thinker is doing into vectors, so that memory can be searched by meaning.
It is `qwen3-embedding:0.6b`, on [Ollama](https://ollama.com):

```sh
ollama serve
ollama pull qwen3-embedding:0.6b
export HARNESS_EMBED_URL=http://localhost:11434
```

**The state reader** reads what the thinker is working on with Qwen3.5 9B (`Qwen3.5-9B-Q4_K_M.gguf`) and gives back the model's
inner state, so that memory can also be searched by the kind of work under way. It fills a graphics card of about 8 GB, so the
embedder is best run on another machine or the processor; a smaller `STATE_WINDOW` uses less. It needs a llama.cpp built with a small
patch and a program of ours, both in `tools/state-reader/`. Its README gives the exact llama.cpp commit and every step:

```sh
export HARNESS_STATE_URL=http://localhost:11435
```

**The thinker can read and change every folder it is given**, and run commands in its container. Give it a folder you have a
copy of.

## Checking a change

```sh
bun run check       # lint, types and tests, on no model
bun run rehearsal -- --out /tmp/rehearsal-1   # whole chats on stand-in models, in real containers
```

## Licence

MIT: see `LICENSE`.
Contact: rileybell484@gmail.com. What it is built on is in `THIRD-PARTY-NOTICES.md`.
