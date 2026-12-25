/**
 * The state reader's cut for a text longer than its window (`tools/state-reader/serve.py`: `cut_to_window`, `cut_at`,
 * `moved`): the last window's worth is read, its start left out at a token's (and a character's) start, and the parts'
 * byte ranges moved to what is read. Run in Python on the service's own functions, without the model or the tokenizer
 * (numpy, which the service needs and these do not, stood in by an empty module).
 */
import { expect, test } from "bun:test";
import { join } from "node:path";

const SERVE = join(import.meta.dir, "../../tools/state-reader/serve.py");

/** `cut_at(raw, starts, limit)` (with `margin`: `cut_to_window(raw, starts, limit, margin)`, the gate) and
 * `moved(parts, cut)` run on the given values, their results as JSON. */
function service(raw: string, starts: readonly number[], limit: number, parts: unknown, margin?: number): unknown {
  const script = `
import importlib.util, json, sys, types
sys.modules["numpy"] = types.ModuleType("numpy")
spec = importlib.util.spec_from_file_location("serve", sys.argv[1])
serve = importlib.util.module_from_spec(spec)
spec.loader.exec_module(serve)
args = json.loads(sys.argv[2])
raw = args["raw"].encode("utf-8")
margin = args.get("margin")
cut = serve.cut_at(raw, args["starts"], args["limit"]) if margin is None else serve.cut_to_window(raw, args["starts"], args["limit"], margin)
print(json.dumps({"cut": cut, "parts": serve.moved(args["parts"], cut) if cut else args["parts"], "rest": raw[cut:].decode("utf-8")}))
`;
  const ran = Bun.spawnSync([
    "python3",
    "-I",
    "-c",
    script,
    SERVE,
    JSON.stringify({ raw, starts, limit, parts, margin }),
  ]);
  if (ran.exitCode !== 0) {
    throw new Error(ran.stderr.toString());
  }
  return JSON.parse(ran.stdout.toString());
}

// "ab cd éf gh": a token at each of these bytes (é is two bytes: a token begins inside it at 7)
const RAW = "ab cd éf gh";
const STARTS = [0, 0, 2, 3, 5, 6, 7, 8, 10, 11];

test("a text that fits the window is read whole, its ranges as given; one over it is cut to the window less the margin", () => {
  const parts = [{ name: "prose", ranges: [[0, 5]], share: 0.75 }];
  // ten tokens: a window of eleven (just under), of ten (at it), read whole, the margin not taken
  expect(service(RAW, STARTS, 11, parts, 2)).toEqual({ cut: 0, parts, rest: RAW });
  expect(service(RAW, STARTS, 10, parts, 2)).toEqual({ cut: 0, parts, rest: RAW });
  // a window of nine (just over): cut to seven, from the fourth token on (byte 3)
  expect(service(RAW, STARTS, 9, [], 2)).toEqual({ cut: 3, parts: [], rest: "cd éf gh" });
});

test("a text over the window: its start left out at the start of the earliest token that leaves the window's worth", () => {
  // ten tokens, a window of five: from the sixth token on, byte 6 (é's start, a character's start already)
  expect(service(RAW, STARTS, 5, [])).toEqual({ cut: 6, parts: [], rest: "éf gh" });
  // a window of four: from the seventh, byte 7, inside é, moved on to the next character's start
  expect(service(RAW, STARTS, 4, [])).toEqual({ cut: 8, parts: [], rest: "f gh" });
});

test("a range wholly in the start left out is gone; one across the cut begins at the read text's start", () => {
  const parts = [
    {
      name: "prose",
      ranges: [
        [0, 2],
        [3, 9],
        [10, 12],
      ],
      share: 0.75,
    },
    { name: "calls", ranges: [[0, 5]], share: 0.5 },
  ];
  expect(service(RAW, STARTS, 5, parts)).toEqual({
    cut: 6,
    parts: [
      {
        name: "prose",
        ranges: [
          [0, 3],
          [4, 6],
        ],
        share: 0.75,
      },
      { name: "calls", ranges: [], share: 0.5 },
    ],
    rest: "éf gh",
  });
});

test("a cold read begins so many tokens before a byte, at a character's start (`cold_cut`)", () => {
  const cold = (at: number, tokens: number): unknown => {
    const script = `
import importlib.util, json, sys, types
sys.modules["numpy"] = types.ModuleType("numpy")
spec = importlib.util.spec_from_file_location("serve", sys.argv[1])
serve = importlib.util.module_from_spec(spec)
spec.loader.exec_module(serve)
args = json.loads(sys.argv[2])
print(json.dumps(serve.cold_cut(args["raw"].encode("utf-8"), args["starts"], args["at"], args["tokens"])))
`;
    const ran = Bun.spawnSync([
      "python3",
      "-I",
      "-c",
      script,
      SERVE,
      JSON.stringify({ raw: RAW, starts: STARTS, at, tokens }),
    ]);
    if (ran.exitCode !== 0) {
      throw new Error(ran.stderr.toString());
    }
    return JSON.parse(ran.stdout.toString());
  };
  // two tokens before byte 10 ("gh"'s token, the ninth): the seventh, which begins inside é, moved on to byte 8
  expect(cold(10, 2)).toBe(8);
  // three before it: the sixth, é's start
  expect(cold(10, 3)).toBe(6);
  // more than there are: from the start
  expect(cold(5, 50)).toBe(0);
});
