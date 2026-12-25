# Setting up the state reader

The state reader is a small service that reads text with a language model and reports what the model's middle
layers looked like while it read. The harness sends it the text of a request the thinker was sent, or is about to
be, and gets back vectors for named parts of it. The curator uses them as one of its ways into the memory, and the
readings are kept with the work they came from.

A run will not start without a state reader that answers.

What is here:

- `serve.py`: the service. `POST /read` a text and the byte ranges of its parts; back comes a vector of 4,096
  numbers a part, raw, of layers 18-22, the block the harness asks by; `STATE_BLOCKS` names others to read as well
  (8-12, 10-13, 13-17, 16-18, and 23-27 with `STATE_TOP_LAYER=27`, see "What the reader leaves out"). A part may also
  ask for each of its 64-token spans on its own (`each_span`, the blocks wanted; `last_spans`, only its last so many),
  which the harness makes its readings from, and a read may be cold (`cold`: only so many tokens before a byte read,
  fresh). `GET /health`. One read at a time. Python 3 with numpy, nothing else.
- `state-reader.cpp`: the reader the service drives, a small program built inside a llama.cpp tree. It holds the
  model; jobs come on its stdin a line each, and it writes the model's state averaged over every 64 tokens at the
  layers the service asks for. Each read builds on the one before it (see "Reads that build on the one before").
- `compare.py`: measures whether a read built on the one before gives exactly what a fresh read gives.
- `CMakeLists.txt`: what makes the reader a target of a llama.cpp tree (step 1).
- `llama.cpp.patch`: the one change to llama.cpp itself (step 1; "What the reader leaves out" says what it does).

The harness reaches the service through `src/driver/state-reader.ts`, at the address set in step 5.

## What you need

- A machine with a graphics card that llama.cpp can use. The reading model fills an 8 GB card at the default
  window of 245,760 tokens. If your embedder runs on the same card, serve the embedder from another machine.
- Python 3 with numpy.
- llama.cpp's source, at commit `18e1bd7e513971330432b4d0f5b217cf5237dbc1`, and what it needs to
  build (CMake, a C++ compiler, your card's toolkit). The patch in step 1 is written against that commit; at another
  it may not apply. A build at one commit reads a text slightly differently from a build at another, so a store's
  readings are best all made by one.
- The reading model as a GGUF file: `Qwen3.5-9B-Q4_K_M.gguf` (Qwen3.5 9B, at the `Q4_K_M` quantisation).
  Another model works only if its vectors are 4,096 numbers long, because the harness expects that size.
- This repository, for the files under `tools/state-reader/`.

## 1. Build the reader inside llama.cpp

Put the reader in the llama.cpp tree as a tool of its own:

```sh
mkdir -p <llama.cpp>/tools/state-reader
cp tools/state-reader/state-reader.cpp tools/state-reader/CMakeLists.txt <llama.cpp>/tools/state-reader/
```

The `CMakeLists.txt` is four lines:

```cmake
set(TARGET llama-state-reader)
add_executable(${TARGET} state-reader.cpp)
target_link_libraries(${TARGET} PRIVATE llama-common llama ${CMAKE_THREAD_LIBS_INIT})
target_compile_features(${TARGET} PRIVATE cxx_std_17)
```

Apply the patch, which adds the reader to `<llama.cpp>/tools/CMakeLists.txt` (one line, `add_subdirectory(state-reader)`)
and makes the change "What the reader leaves out" describes:

```sh
git -C <llama.cpp> apply <this repository>/tools/state-reader/llama.cpp.patch
```

Configure with your card's backend on (for an NVIDIA card, `-DGGML_CUDA=ON`; llama.cpp's build guide has the
rest), then build the reader:

```sh
cmake -S <llama.cpp> -B <llama.cpp>/build -DCMAKE_BUILD_TYPE=Release -DGGML_CUDA=ON
```

```sh
cmake --build <llama.cpp>/build --config Release --target llama-state-reader llama-server
```

The programs are now at `<llama.cpp>/build/bin/llama-state-reader` and `<llama.cpp>/build/bin/llama-server`.

## 2. Start the tokenizer server

The service asks an ordinary llama.cpp server where each token of a text starts. It needs only that server's
`/tokenize`, so it can run on the processor with a small context and no card:

```sh
<llama.cpp>/build/bin/llama-server -m <path to>/Qwen3.5-9B-Q4_K_M.gguf -ngl 0 --device none -c 512 -np 1 --no-warmup --port 8080
```

Any quantisation of the same model will do, since the tokenizer is the same. Check it answers:

```sh
curl -s localhost:8080/tokenize -H 'Content-Type: application/json' -d '{"content":"hello"}'
```

You should see a JSON object with a `tokens` list.

## 3. Start the service

The service reads its settings from the environment:

| setting | default | what it is |
|---|---|---|
| `STATE_DIR` | `~/state-reader` | the folder the next two default under |
| `STATE_READER` | `$STATE_DIR/llama.cpp-state/build/bin/llama-state-reader` | the program built in step 1 |
| `STATE_MODEL` | `$STATE_DIR/models/Qwen3.5-9B-Q4_K_M.gguf` | the reading model |
| `STATE_PORT` | `11435` | the port it listens on |
| `STATE_TOKENIZE_URL` | `http://localhost:8080/tokenize` | the tokenizer server from step 2 |
| `STATE_WINDOW` | `245760` | the most tokens it reads at once; a longer text is read from where its last window's worth (less 256 tokens) begins, and the answer's `left_out` says how many tokens and bytes of its start were left out |
| `STATE_TMP` | `/dev/shm` | where a text and its reading are held while read, then removed; on macOS set it to a folder that exists |
| `STATE_BLOCKS` | `18-22` | the blocks of layers given, comma-separated, of `8-12`, `10-13`, `13-17`, `16-18`, `18-22` and `23-27`; the harness asks by 18-22 alone, and the others add little beside it |
| `STATE_TOP_LAYER` | `22` | the last layer read: the service gives the blocks of layers up to it, and the reader loads and runs nothing above it. `27` gives the block 23-27 as well, for a smaller window |
| `STATE_CACHE` | `q8_0` | the number type of the model's memory of what it has read; `q5_0` and `q4_0` take less of the card for a longer window and move a reading very little |
| `STATE_REUSE` | `1` | `0`: every read from the start, nothing kept from the read before (see "Reads that build on the one before") |

```sh
STATE_READER=<llama.cpp>/build/bin/llama-state-reader STATE_MODEL=<path to>/Qwen3.5-9B-Q4_K_M.gguf python3 tools/state-reader/serve.py
```

When the model is loaded it prints a line like:

```
state reader: Qwen3.5-9B-Q4_K_M, window 245760, layers 18 to 22, cache q8_0, building on the read before, on :11435
```

It listens on every network interface and has no password. Run it only on a network you trust.

## 4. Check it is working

```sh
curl -s localhost:11435/health
```

Expected:

```
{"ok": true, "model": "Qwen3.5-9B-Q4_K_M", "window": 245760, "span": 64, "blocks": ["18-22"], "dim": 4096, "reuse": true}
```

The health check does not use the tokenizer server, so also try a read:

```sh
curl -s localhost:11435/read -H 'Content-Type: application/json' -d '{"text":"A short text to read, long enough for a few tokens.","parts":[{"name":"all","ranges":[[0,51]],"share":0.5}]}'
```

(The text is 51 bytes; a range's end is the byte after it, so `[0,51]` is the whole text.)

You should see `"model"`, `"tokens": 13`, and one part named `all` with `"tokens": 13`, `"spans": 1` and, under
`"blocks"`, one long base64 string (about 21,800 characters) for `18-22`, and `"reused": {"kept": 0, "decoded": 13}` (a text under 512 tokens is always read fresh). An answer with `"error"` names what went wrong: "the tokenizer's pieces do not add up to the text"
means the tokenizer server's model does not match.

## 5. Point the harness at it

Set the address in the environment where you start the run:

```sh
export HARNESS_STATE_URL=http://<your host>:11435
```

## When it cannot be reached

If no address is set, the run ends before any model is called, and says that a live run with memory needs a state
reader and none is set. If an address is set but `/health` does not answer `ok` within 10 seconds, it ends the same way
and says which: it could not be reached, it answered but not ok, or it did not answer in time. Check the service is
running, the port is open, and the address has no typo.

A read that fails during a run, or takes longer than 15 minutes, is tried again before it is given up. If the first
read fails, the tokenizer server is the likely cause, since the start-up check does not test it.

To try the harness with no state reader, use the rehearsal (`tools/rehearsal/`), whose stand-in server answers for it.

## Reads that build on the one before

The harness reads the thinker's context many times a chat, and between two rebuilds of the thinker's view that
context only grows at its end, so one read's text mostly begins with the last one's. The reader keeps what its last
read decoded (its tokens, the model's memory, the 64-token spans' averages) and a new read decodes only from where
the two texts' tokens stop agreeing, or a little before it. The answer is the one a fresh read of the whole text
gives, to the bit (measured with `compare.py`), because:

- a read resumes only at a multiple of 512 tokens, the batch the reader decodes in, so every batch is the very batch
  a fresh read decodes, and earlier tokens' place in the model's memory (an 8-bit cache) holds the bits a fresh read
  would have put there;
- 512 is a multiple of the 64-token span, so the spans before the resumption are whole, and their averages are kept;
  the service then works out every vector from all the spans, as for a fresh read;
- the reading model has recurrent layers beside its attention, whose state exists only for the last token read, so
  the reader keeps a copy of that state at a few batch ends (about 50 MB each, in the machine's memory, not the
  card's: at most nine, about 450 MB, at the full window), one for each stretch back from the last read's end (0, 1,
  2-3, 4-7, 8-15, ... batches), carried across reads, and resumes at the latest one the new text still agrees with.

The answer's `reused` says how many tokens were kept and how many decoded (`kept` 0: a fresh read). A text that
agrees with the last on fewer than 512 tokens (a new view, a different text) is read fresh. So is a text longer than
the window: its start is left out where its last window's worth begins, which moves with its length, so two such
reads do not begin alike and each is a fresh read. `STATE_REUSE=0` makes every read fresh, and a request
with `"fresh": true` asks for one fresh read; either is how to have a fresh read to compare with.

To measure it against a running service (it takes some minutes a text; no text is printed):

```sh
STATE_URL=http://localhost:11435 python3 tools/state-reader/compare.py <text file> [<text file> ...]
```

For each text it reads it fresh twice, then for each prefix (`PREFIXES`, default `0.5,0.9,0.99` of its bytes) reads
the prefix and then the whole text built on it, and reads the prefix with another ending built on the whole text; then
it grows the text from 60% a tenth at a time, each read built on the one before, as in a chat, and reads 65% of it
with another ending built on the last of those. Each built-on read is compared with a fresh read of the same text over the whole text and sixteen slices of it, block
by block: bit-identical, or the largest difference and the smallest cosine.

## What the reader leaves out

A state read wants the model's state at its middle layers and nothing the model would say next. `llama.cpp.patch`
makes llama.cpp honour one setting, `LLAMA_TOP_LAYER`, which the service sets from `STATE_TOP_LAYER`:
for this model, the blocks above that layer and the step that turns the last layer into the next word are neither
loaded onto the card nor run, and no memory is kept for them. With the setting absent the patch changes nothing.
Each layer is built only on the ones below it, so what is read at the layers kept is unchanged: readings at 18-22
were bit-identical with the cut at 22, at 27 and with no cut.

Measured on an 8 GB card with the 8-bit cache, on llama.cpp at the commit above:

| `STATE_TOP_LAYER` | card used at a window of 110,592 | largest window that read | a 78,000-token read |
|---|---|---|---|
| none (unpatched) | about 7,600 MiB | 110,592 | 51 s |
| `27` | 6,611 MiB | 163,840 | 45 s |
| `22` | 5,523 MiB | 245,760 | 36 s |

A window that starts is not yet one that reads: a read needs some of the card beyond what the start takes, so a
window is trusted only after a text that fills it has been read. With `STATE_CACHE=q4_0` the cut at 27 read at a
window of 245,760 as well (a 210,000-token text in 177 s), its readings a cosine of 0.9999 from the 8-bit ones.
The model was trained to 262,144 tokens; that window did not start on this card at either setting.

## What it costs

- Time: one read at a time. A fresh read of about 41,000 tokens takes about 16 seconds, of 78,000 about 36, and of
  a whole window (245,504) about 174. A read built on the one before takes the time of what it decodes: the same text again, or one
  grown by a few hundred tokens, under a second. Pauses do not wait for a read; a checkpoint waits for its pause's
  read until it comes back or fails.
- Memory: the model at four bits, its layers up to 22 on the card with an 8-bit cache, fills an 8 GB card at the
  default window (about 7,600 MiB of it, and about 3 GB of the machine's own memory). A smaller `STATE_WINDOW` uses
  less: at 110,592 about 5,500 MiB.
- Disk: the service keeps and logs nothing of a text.
