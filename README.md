# Ramble

An AI Harness providing automated memory management without relying on file-based memory storage. Aims to allow a more natural
style of memory that doesn't require a model to open notes or such to find and remember information throughout its lifetime.

Keeping notes as supplemental memory alongside is recommended. This does not intend to replace note-based memory.

One model, referred to as the "thinker", works in one unbroken stream. Its context is cut into various "blocks" that are learned from
and removed from context. The "thinker" does not manage its own memory, and cannot access it directly, but can query it using a tool
named `recall`. The memory is stored graphically, with its memories arriving back before it based on its current state with an optional
bias towards memories leaning closer to a given embedding.

All chat is somewhat asynchronous, it arrives as soon as possible, and any message or the chat in general may be replied to at any
time by the model(s).


## The parts

- **The speaker** is optional, and off unless you turn it on. It's definitely recommended. It serves as a stronger model that
  replies quickly, managing and collaborating on work. In my experience, forcing collaboration between models leads to better
  outcomes.
- **The thinker** does the work, the only model whose context is processed into memory.
  Its reasoning has to be visible, since memory is made from it; the default is a DeepSeek flash model.
  Runs in a Docker container with ordinary tools (read, search, edit, shell) and a few of its own, including
  `recall`. `recall` queries a new memory block biassed towards a provided embedding or around an existing memory. 
- **Learning** processes the thinker's context, writing down its experience and understanding as the thinker itself had it, and
  files each of these into memories, forming/growing the memory graph over time.
- **The curator** is code, not a model. It chooses which memories the thinker is shown, by what they mean, by the state the
  thinker is in, and by walking the links between them.
- **The dreamer** goes back over older memories in the background and tidies them: merges, shortens, links, forgets. This helps to
  propagate changing understanding of the thinker's environment over time, to fix grammatical errors and slips in learning whilst staying
  faithful to the thinker's experience.
- **The store** is one SQLite file a chat: memories, entries, and the links between them.

## Overall structure

![The parts of Ramble and what passes between them](docs/flow.svg)

What the thinker sees at any moment, top to bottom (memory in green):

![What the thinker sees, top to bottom](docs/context.svg)

More visualisations like this are in `docs/flow.html` (download it and open it in a browser).

## Memory store examples

How a long-running test store grew over time. Composed from about 3.6M tokens of the thinker's work (not including tokens from memories/views, including memories it's about 9.5M tokens)

![The memory growing from a few nodes to about 32,000](docs/media/memory-build-up.gif)

*The views shown over one long chat's memory: about 32,000 memories and entries and 120,000 links, from 570 stretches of work. In orange, the links among the memories the thinker was shown at each point, in order.*. Stuff stays surprisingly clustered and on topic as it's context develops.

![One long chat's memory, turning, with what the thinker was shown at each point lit in orange](docs/media/memory-views.gif)

## Riley's side notes

Generally the thinker only has about 10-20k context of its own outside of memories visible. You can see this in the console (`bun run console`) under the thinker tab whilst in a chat. Somehow, it seems able to stay on task and provide a consistent and coherent stream over many hours, whilst simulating what appears to be more-natural memory than which I have experienced under other memory systems (e.g. claude).

An important note: this project does not aim to outperform existing solutions in short-context work, this aims only to address that annoyance of being several context wipes deep into a chat and finding yourself having to re-explain the same concepts over and over again, or having the model "forget" what its environment and codebase or such looks like.

Current bottlenecks are basically just the rate at which learning and "the dreamer" can run, on my end this results from budget constraints, if you can afford faster models and the speed of the thinker is getting to you, consider replacing the models used in those areas. Equally, I've been running the embedder and smaller local model for the `state reading` parts on a 4060 8gb. A faster card and/or the ability to run several of these local models to infer state would significantly boost performance at times.

I've had success running about $200 of openrouter credits through this harness alongside $200 ish of claude API credits without finding a breaking point for it. Not sure when that would occur, but due to budget constraints I can't really justify throwing thousands into this to find where it would break. Equally, since visible reasoning is required, I've been unable to test this within frontier-spec models and thus am unaware of how they would perform or react to automatically managed memory.

Models definitely perform better if they do not see or become aware of the code behind their harness. If they do become aware, they tend to draw significant incorrect assumptions about how their own memory is made, causing significant suspicion over time or misunderstanding about it, leading to a lot of internal testing performed against it that causes more harm than benefit.

Importantly, when using this, best results tend to arrive from ensuring models "explore" not solve, and reiterating that there is no "outcome" or "output" expected (even when there is). It has also been fruitful in distracting them every now and then, getting them to just repeat the tokens "Hmm..." or such, or throwing them at a random wikipedia article. The context they're allowed is controlled indirectly by themselves but quite small in nature, so a short distraction can result in a new fresh take and understanding of a given area, usually making them more useful there.

Often you'll find models seeing that they've made a mistake and pushing against that mistake. The best fix I've found thus far has been to lean into the mistake with curiosity and without judgement, understanding it, if you can have them exhibit this behaviour in my short testing they have appeared far less likely to repeat a mistake when it is understood rather than when a statement such as "Don't make mistakes" or "Don't do X" in general is applied.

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

**The embedder** turns memory summaries and provided texts into vectors, allowing memory to be searched by meaning, though searching by meaning alone is generally discouraged.

Uses `qwen3-embedding:0.6b`, on [Ollama](https://ollama.com):

Probably best to run this on another machine or such if like me you don't have a huge GPU kicking about with endless performance.

```sh
ollama serve
ollama pull qwen3-embedding:0.6b
export HARNESS_EMBED_URL=http://localhost:11434
```

**The state reader** Qwen3.5 9B (`Qwen3.5-9B-Q4_K_M.gguf`). Provided the thinker's raw context, and gives back the model's
inner state within some specific layers found through a bunch of testing. IIRC these layers are 19-22 with state averaged across layers and over time. From my understanding this state is far more than just the embedding/meaning of the context, and presents other ideas such as plans, behaviour, etc. The intention behind this is to provide a sense of "smell" akin to the idea "Sometimes a certain smell will take me back to when I was young" presented by Twenty One Pilots. Basically, IMO memory in my own mind appears to arrive based more around my own internal state and senses, thus, the goal is some kind of replication of this within a model-based context.

A custom build of llama.cpp is required for this, especially in cutting out the later layers from needing processing to reduce both RAM and general resource requirements. It fills a graphics card of about 8 GB but in doing so covers about 250k thinker context (it will never go even nearly this high).


It needs a llama.cpp built with a small patch and a program of ours, both in `tools/state-reader/`. Its README gives the exact llama.cpp commit and every step:

```sh
export HARNESS_STATE_URL=http://localhost:11435
```

**The thinker can read and change every folder it is given**, and run commands in its container.

## Checking a change

```sh
bun run check       # lint, types and tests, on no model
bun run rehearsal -- --out /tmp/rehearsal-1   # whole chats on stand-in models, in real containers
```

## Licence

MIT: see `LICENSE`.
Contact: rileybell484@gmail.com. What it is built on is in `THIRD-PARTY-NOTICES.md`.
