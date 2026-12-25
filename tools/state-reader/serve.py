#!/usr/bin/env python3
"""The state reader's service. Runs on the machine that has the reading model.

One reading model is kept loaded. `POST /read` reads one text whole (the request a thinker had in front of it) and
gives back, for each named part of that text, the model's state over blocks of its middle layers, averaged over the
64-token spans that are mostly that part. That vector is a "state smell": what the reading model's inside looked like
while it read that part where it stands, with everything before it in view.

    POST /read   {"text": str, "parts": [{"name": str, "ranges": [[start_byte, end_byte], ...], "share": 0.75,
                             "each_span": ["18-22"] (optional), "last_spans": int (optional)}, ...],
                  "fresh": bool (optional: read from the start, nothing kept from the read before),
                  "cold": {"at": byte, "tokens": int} (optional: read only from that many tokens before the byte)}
              -> {"model": str, "tokens": int, "span": 64,
                  "parts": [{"name": str, "tokens": int, "spans": int, "blocks": {"8-12": b64 | null, ...},
                             "each_span": [{"bytes": [a, b], "tokens": int, "blocks": {"18-22": b64}}, ...]}, ...],
                  "reused": {"kept": int, "decoded": int},
                  "left_out": {"tokens": int, "bytes": int}}   (left_out only for a text longer than the window)
    GET  /health -> {"ok": true, "model": str, "window": int, "span": 64, "blocks": [...], "dim": 4096, "reuse": bool}

A part's `ranges` are byte ranges of the text (UTF-8). A 64-token span counts for a part when at least `share` of its
tokens begin inside the part's ranges; each such span is weighed by how many do. A text longer than the window is read
from where its last window's worth begins: its start is left out, the parts' ranges moved to what is read (a range
wholly in the start gone, one across the cut clipped), and `left_out` says how many tokens and bytes. `blocks` are
little-endian float32, base64; null when no span counts (a part too short or too scattered has no smell). Each layer is
brought to the same size before a block is averaged. One read at a time; a long text takes about a minute. A part that
names blocks in `each_span` is also given each of its spans on its own, in order: the span's byte range in the text as
sent, how many of its tokens are the part's, and its vector at each block named (what the part's vector averages);
`last_spans` gives only its last so many (a reading back from now needs only the end). A `cold` read begins `tokens`
tokens before the byte `at` (at a token's and a character's start), fresh, so that what it reads carries only that much
before it: the parts' ranges are moved to what is read, as for a text over the window, the spans' bytes are still the
whole text's, and `cold_cut` says where it began.

The reader (`state-reader.cpp`, built into a llama.cpp tree) holds the model and writes the state averaged over every
64 tokens at the layers of the blocks given (`STATE_BLOCKS`, `STATE_TOP_LAYER`); a standing llama.cpp server with the
same tokenizer gives each token's place in the text. Nothing of any text is logged or kept: the text and the reading
are written to memory-backed temp files and removed when the read ends. Settings from the environment; see `README.md`.

A read builds on the one before it: the reader keeps the last read's tokens, its 64-token spans' means and the model's
memory, and decodes only from the latest kept batch end where the new text's tokens still agree with the last one's, so
that a text grown at its end costs only its new part. The answer is the one a fresh read gives (the batches and spans
line up exactly; `state-reader.cpp` says how, `compare.py` measures it); `reused` says how many tokens were kept and
how many decoded. `STATE_REUSE=0` turns it off (every read fresh), and a request's `"fresh": true` asks for one fresh
read. A text cut to the window begins at a different token each time its length changes, so those reads agree on
nothing at their start and are fresh.
"""
import base64, bisect, http.server, json, os, struct, subprocess, sys, tempfile, threading, time, urllib.request

import numpy as np

PORT = int(os.environ.get("STATE_PORT", "11435"))
# the folder that holds the reader's llama.cpp tree and the model, unless each is named on its own
DIR = os.environ.get("STATE_DIR", "~/state-reader")
READER = os.path.expanduser(os.environ.get("STATE_READER", f"{DIR}/llama.cpp-state/build/bin/llama-state-reader"))
MODEL = os.path.expanduser(os.environ.get("STATE_MODEL", f"{DIR}/models/Qwen3.5-9B-Q4_K_M.gguf"))
TOKENIZE = os.environ.get("STATE_TOKENIZE_URL", "http://localhost:8080/tokenize")
WINDOW = int(os.environ.get("STATE_WINDOW", "245760"))
TMP = os.environ.get("STATE_TMP", "/dev/shm")
# "0": every read from the start, nothing kept from the read before
REUSE = os.environ.get("STATE_REUSE", "1") != "0"
# the cache's number type: `q8_0` is 8.5 bits a value; `q5_0` and `q4_0` take less of the card
CACHE = os.environ.get("STATE_CACHE", "q8_0")
# the last layer read: the blocks of layers above it are not given, and a reader built in a tree that
# `llama.cpp.patch` was applied to neither loads nor runs anything above it. 22 is the last the harness asks by; 27
# gives the block 23-27 as well
TOP = int(os.environ.get("STATE_TOP_LAYER", "22"))
SPAN = 64
ALL_BLOCKS = {"8-12": range(8, 13), "10-13": range(10, 14), "13-17": range(13, 18), "16-18": range(16, 19), "18-22": range(18, 23), "23-27": range(23, 28)}
# the blocks given, comma-separated: 18-22 alone, the one the harness asks by. The others turn up mostly the same
# earlier moments, leaning only a little towards prose (10-13, 16-18) or raw output (23-27)
WANTED = os.environ.get("STATE_BLOCKS", "18-22").split(",")
BLOCKS = {b: r for b, r in ALL_BLOCKS.items() if b in WANTED and r[-1] <= TOP}
LAYERS = sorted({layer for r in BLOCKS.values() for layer in r})
NAME = os.path.basename(MODEL).removesuffix(".gguf")


class Reader:
    """The reading model, loaded once; jobs go in on its stdin a line each and it answers a line each."""

    def __init__(self):
        env = {**os.environ, "STATE_SPAN": str(SPAN), "STATE_LAYERS": ",".join(map(str, LAYERS)), "LLAMA_TOP_LAYER": str(TOP)}
        flags = ["-m", MODEL, "-ngl", "99", "-c", str(WINDOW), "--cache-type-k", CACHE, "--cache-type-v", CACHE]
        flags += ["--flash-attn", "on", "-b", "512", "-ub", "512"]
        self.proc = subprocess.Popen([READER, *flags], env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        line = self.proc.stdout.readline().strip()
        if line != "READY":
            raise RuntimeError(f"the reader did not start: {line!r}")
        self.lock = threading.Lock()

    def read(self, text_path, out_path, fresh=False):
        """The state file for one text, or an error line; one at a time. The tokens read, and how many of them were
        kept from the read before (0 for a fresh read)."""
        with self.lock:
            self.proc.stdin.write(f"{text_path}\t-\t{out_path}" + ("\tfresh" if fresh or not REUSE else "") + "\n")
            self.proc.stdin.flush()
            answer = self.proc.stdout.readline().strip().split("\t")
        if not answer or answer[0] != "OK":
            raise ValueError("the reader could not read it: " + " ".join(answer[2:] or answer))
        said = dict(field.split(" ", 1) for field in answer[2:])
        return int(said["tokens"]), int(said.get("kept", "0"))


def token_starts(raw):
    """Where each token begins in the text, in bytes, as the reader tokenizes it (special tokens not parsed)."""
    body = {"content": raw.decode("utf-8"), "with_pieces": True, "add_special": True, "parse_special": False}
    req = urllib.request.Request(TOKENIZE, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    toks = json.load(urllib.request.urlopen(req, timeout=600))["tokens"]
    lens = np.array([len(t["piece"].encode("utf-8")) if isinstance(t["piece"], str) else len(t["piece"]) for t in toks])
    if int(lens.sum()) != len(raw):
        raise ValueError("the tokenizer's pieces do not add up to the text")
    return np.concatenate([[0], np.cumsum(lens)[:-1]])


def blocks_of(path):
    """Each block of layers as one row a span: every layer brought to the same size, then the block's layers averaged."""
    with open(path, "rb") as fh:
        head = fh.read(24)
        if head[:4] != b"HSP1":
            raise ValueError("not a span file")
        n_layers, n_spans, dim, n_tokens, span = struct.unpack_from("<5i", head, 4)
        out = {b: np.zeros((n_spans, dim), dtype=np.float64) for b in BLOCKS}
        for _ in range(n_layers):
            (layer,) = struct.unpack("<i", fh.read(4))
            x = np.frombuffer(fh.read(n_spans * dim * 4), dtype="<f4").reshape(n_spans, dim)
            size = float(np.linalg.norm(x, axis=1).mean()) + 1e-12
            for b, layers in BLOCKS.items():
                if layer in layers:
                    out[b] += (x / size) / len(layers)
    return out, n_spans, n_tokens, span


def cut_at(raw, starts, limit):
    """Where the read begins, in bytes: 0 when the text's tokens (`starts`, each token's first byte) are at most `limit`;
    otherwise the first byte of the earliest token that leaves `limit` tokens from it on, moved forward to the start of
    a character (a token may begin inside one), so the start is left out and the end kept whole."""
    if len(starts) <= limit:
        return 0
    cut = int(starts[len(starts) - limit])
    while cut < len(raw) and (raw[cut] & 0xC0) == 0x80:
        cut += 1
    return cut


def cut_to_window(raw, starts, window, margin):
    """Where the read begins: 0 for a text of at most `window` tokens, read whole; a longer one is cut to
    `window - margin`, the margin for the cut text tokenizing a little differently."""
    return 0 if len(starts) <= window else cut_at(raw, starts, window - margin)


def moved(parts, cut):
    """The parts with their byte ranges moved to the text that begins at `cut`: a range wholly before it is gone, one
    that straddles it begins at the new text's start."""
    out = []
    for part in parts:
        ranges = [[max(a, cut) - cut, b - cut] for a, b in part["ranges"] if b > cut]
        out.append({**part, "ranges": ranges})
    return out


# the tokens kept free below the window when a long text's start is left out: the text cut where it was may tokenize a
# little differently from the same stretch read whole, so the count is checked again after the cut
MARGIN = 256


def cold_cut(raw, starts, at, tokens):
    """Where a cold read begins, in bytes: the first byte of the token `tokens` before the first token that begins at or
    after byte `at` (0 where there are not that many), moved forward to the start of a character."""
    first = bisect.bisect_left(starts, at)
    cut = int(starts[max(0, first - tokens)])
    while cut < len(raw) and (raw[cut] & 0xC0) == 0x80:
        cut += 1
    return cut


def smells(text, parts, reader, fresh=False, cold=None):
    if cold is not None:
        # a cold read: only `tokens` before `at` read, fresh; what it gives moved back to the whole text
        raw = text.encode("utf-8")
        cut = cold_cut(raw, token_starts(raw), int(cold["at"]), int(cold["tokens"]))
        answer = smells(raw[cut:].decode("utf-8"), moved(parts, cut), reader, True)
        for part in answer["parts"]:
            for one in part.get("each_span", []):
                one["bytes"] = [one["bytes"][0] + cut, one["bytes"][1] + cut]
        answer["cold_cut"] = cut
        return answer
    raw = text.encode("utf-8")
    starts = token_starts(raw)
    whole = len(starts)
    # longer than the reader's window: the last window's worth is read, the most recent work being what a
    # reading is for, and the answer says how much of the start was left out
    cut = cut_to_window(raw, starts, WINDOW, MARGIN)
    tries = 0
    while cut > 0:
        starts = token_starts(raw[cut:])  # counted as it will be read, not assumed
        if len(starts) <= WINDOW:
            break
        tries += 1
        if tries == 3:
            raise ValueError(f"the text's end, cut to the window, is still {len(starts)} tokens")
        cut += cut_at(raw[cut:], starts, WINDOW - MARGIN)
    if cut > 0:
        raw = raw[cut:]
        parts = moved(parts, cut)
    with tempfile.TemporaryDirectory(dir=TMP, prefix="state-") as tmp:
        text_path, out_path = os.path.join(tmp, "text"), os.path.join(tmp, "state")
        with open(text_path, "wb") as fh:
            fh.write(raw)
        n_read, kept = reader.read(text_path, out_path, fresh)
        if n_read != len(starts):
            raise ValueError(f"the reader read {n_read} tokens and the tokenizer gave {len(starts)}")
        by_block, n_spans, n_tokens, span = blocks_of(out_path)
    in_span = np.minimum(np.arange(n_tokens) // span, n_spans - 1)
    total = np.bincount(in_span, minlength=n_spans).astype(np.float64)
    made = []
    for part in parts:
        inside = np.zeros(n_tokens, dtype=bool)
        for a, b in part["ranges"]:
            inside |= (starts >= a) & (starts < b)
        count = np.bincount(in_span, weights=inside, minlength=n_spans)
        picked = np.where((count >= float(part.get("share", 0.75)) * total) & (count > 0))[0]
        vectors = {b: None for b in BLOCKS}
        if len(picked):
            w = count[picked]
            for b, rows in by_block.items():
                v = (rows[picked] * w[:, None]).sum(0) / w.sum()
                vectors[b] = base64.b64encode(v.astype("<f4").tobytes()).decode()
        one = {"name": part["name"], "tokens": int(count[picked].sum()), "spans": int(len(picked)), "blocks": vectors}
        if part.get("each_span"):
            # each of the part's spans on its own: its byte range in the whole text as sent, its tokens of the part, its
            # vector at each block of layers asked for; only the last so many where asked
            ends = np.append(starts, len(raw))
            last = part.get("last_spans")
            chosen = picked if last is None else picked[max(0, len(picked) - int(last)):]
            one["each_span"] = [
                {
                    "bytes": [int(ends[i * span]) + cut, int(ends[min((i + 1) * span, n_tokens)]) + cut],
                    "tokens": int(count[i]),
                    "blocks": {b: base64.b64encode(by_block[b][i].astype("<f4").tobytes()).decode()
                               for b in part["each_span"] if b in by_block},
                }
                for i in chosen
            ]
        made.append(one)
    answer = {"model": NAME, "tokens": int(n_tokens), "span": span, "parts": made}
    # how much of the read before was built on: tokens kept, and tokens decoded for this one
    answer["reused"] = {"kept": kept, "decoded": int(n_tokens) - kept}
    if cut > 0:
        # how much of the start was left out: the whole text's tokens less those read, and its bytes
        answer["left_out"] = {"tokens": int(whole - n_tokens), "bytes": int(cut)}
    return answer


class Handler(http.server.BaseHTTPRequestHandler):
    reader = None

    def send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path != "/health":
            return self.send(404, {"error": "no such place"})
        self.send(200, {"ok": True, "model": NAME, "window": WINDOW, "span": SPAN, "blocks": list(BLOCKS), "dim": 4096, "reuse": REUSE})

    def do_POST(self):
        if self.path != "/read":
            return self.send(404, {"error": "no such place"})
        started = time.time()
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
            answer = smells(body["text"], body.get("parts", []), self.reader, bool(body.get("fresh", False)), body.get("cold"))
        except (KeyError, TypeError, json.JSONDecodeError) as err:
            return self.send(400, {"error": f"not a read: {err}"})
        except ValueError as err:
            return self.send(422, {"error": str(err)})
        answer["seconds"] = round(time.time() - started, 1)
        self.send(200, answer)

    def log_message(self, fmt, *args):  # one line a request, no text of it
        sys.stderr.write(f"{time.strftime('%H:%M:%S')} {self.command} {self.path} {args[1] if len(args) > 1 else ''}\n")


if __name__ == "__main__":
    Handler.reader = Reader()
    sys.stderr.write(f"state reader: {NAME}, window {WINDOW}, layers {LAYERS[0]} to {LAYERS[-1]}, cache {CACHE}, {'building on the read before' if REUSE else 'every read fresh'}, on :{PORT}\n")
    http.server.ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
