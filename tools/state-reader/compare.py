#!/usr/bin/env python3
"""Does a read that builds on the one before give what a fresh read gives?

For each text: a fresh read of the text twice (whether a fresh read is even the same twice), then for each prefix a
fresh read of the prefix followed by a read of the whole text built on it, and a read of the prefix with another ending
after the whole text (a text that parts from the last one partway); then a chain of reads, the text grown a tenth at a
time as in a chat, and a text parting from the chain's last read partway. Each built-on read is compared with the fresh read
of the same text, part by part and block by block: bit-identical, or the largest difference and the smallest cosine.
The parts are the whole text and sixteen equal slices of it, so a difference anywhere along the text shows.

usage: compare.py TEXT_FILE [TEXT_FILE ...]   STATE_URL the service (default http://localhost:11435);
       PREFIXES the shares of each text read first (default "0.5,0.9,0.99"). No text is printed.
"""
import base64, json, os, sys, time, urllib.request

import numpy as np

URL = os.environ.get("STATE_URL", "http://localhost:11435")
PREFIXES = [float(x) for x in os.environ.get("PREFIXES", "0.5,0.9,0.99").split(",")]
SLICES = 16


def read(text, fresh):
    n = len(text.encode("utf-8"))
    parts = [{"name": "whole", "ranges": [[0, n]], "share": 0.5}]
    parts += [{"name": f"slice {i}", "ranges": [[n * i // SLICES, n * (i + 1) // SLICES]], "share": 0.5} for i in range(SLICES)]
    body = json.dumps({"text": text, "parts": parts, "fresh": fresh}).encode()
    req = urllib.request.Request(URL + "/read", data=body, headers={"Content-Type": "application/json"})
    started = time.time()
    got = json.load(urllib.request.urlopen(req, timeout=1800))
    got["took"] = time.time() - started
    return got


def vectors(answer):
    return {(p["name"], b): (None if v is None else np.frombuffer(base64.b64decode(v), dtype="<f4"))
            for p in answer["parts"] for b, v in p["blocks"].items()}


def compare(label, one, other):
    """One line: the reads' sizes and times, and how far apart their vectors are, by block over every part."""
    a, b = vectors(one), vectors(other)
    line = [f"{label}: {one['tokens']} tokens, kept {one['reused']['kept']}, decoded {one['reused']['decoded']}, "
            f"{one['took']:.1f}s (the fresh read {other['took']:.1f}s)"]
    if a.keys() != b.keys():
        return line[0] + "\n    different parts"
    same_shape = [(p["spans"], p["tokens"]) for p in one["parts"]] == [(p["spans"], p["tokens"]) for p in other["parts"]]
    if not same_shape:
        line.append("parts' spans or tokens differ")
    for block in sorted({k[1] for k in a}):
        keys = [k for k in a if k[1] == block]
        nulls = sum((a[k] is None) != (b[k] is None) for k in keys)
        pairs = [(a[k], b[k]) for k in keys if a[k] is not None and b[k] is not None]
        identical = all(x.tobytes() == y.tobytes() for x, y in pairs) and nulls == 0
        if identical:
            line.append(f"{block}: bit-identical ({len(pairs)} vectors)")
            continue
        largest = max(float(np.abs(x.astype(np.float64) - y).max()) for x, y in pairs)
        cosine = min(float(x.astype(np.float64) @ y / (np.linalg.norm(x) * np.linalg.norm(y))) for x, y in pairs)
        differ = sum(x.tobytes() != y.tobytes() for x, y in pairs)
        line.append(f"{block}: {differ} of {len(pairs)} vectors differ, largest difference {largest:.3e}, "
                    f"smallest cosine {cosine:.9f}" + (f", {nulls} null in one only" if nulls else ""))
    return "\n    ".join(line)


def cut(text, share):
    """The text up to `share` of its bytes, ended at the line before (a whole character, as a real text grows)."""
    raw = text.encode("utf-8")
    at = raw.rfind(b"\n", 0, int(len(raw) * share)) + 1
    return raw[:at].decode("utf-8")


for path in sys.argv[1:]:
    text = open(path, encoding="utf-8").read()
    name = os.path.basename(path)
    fresh = read(text, True)
    print(compare(f"{name}, fresh against fresh", read(text, True), fresh), flush=True)
    print(compare(f"{name}, the same text again, built on itself", read(text, False), fresh), flush=True)
    for share in PREFIXES:
        start = cut(text, share)
        read(start, True)
        print(compare(f"{name}, built on its first {share:.0%}", read(text, False), fresh), flush=True)
        # the prefix with another ending (a later stretch of the text), read after the whole text: the two part where
        # the prefix ends
        other = start + text[len(text) // 3 : len(text) // 3 + len(text) - len(start)]
        other_fresh = read(other, True)
        read(text, True)
        print(compare(f"{name}, its first {share:.0%} with another ending, built on the whole", read(other, False), other_fresh), flush=True)
    # a chain, as in a chat: the text grown a tenth at a time from 60%, each read built on the one before, the last
    # compared; then the first 65% with another ending, built on the chain's last read (resumed from a batch end kept
    # from an earlier read in the chain)
    read(cut(text, 0.6), True)
    for share in (0.7, 0.8, 0.9):
        read(cut(text, share), False)
    print(compare(f"{name}, grown from 60% a tenth at a time, each read built on the one before", read(text, False), fresh), flush=True)
    start = cut(text, 0.65)
    other = start + text[len(text) // 3 : len(text) // 3 + len(text) - len(start)]
    other_fresh = read(other, True)
    read(cut(text, 0.6), True)
    for share in (0.7, 0.8, 0.9, 1.0):
        read(cut(text, share), False)
    print(compare(f"{name}, its first 65% with another ending, built on the chain", read(other, False), other_fresh), flush=True)
