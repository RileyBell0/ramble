/**
 * OpenRouter's streamed reply put back together is the reply its unstreamed request gives (`src/driver/openrouter.ts`,
 * `dataOf` and `assembled`): each case a stream as server-sent bytes, cut at awkward places, beside the unstreamed
 * answer it stands for; read by the route's own `fromWire` and `usedBy`, both must give the same. Nothing is sent
 * anywhere.
 */
import { expect, test } from "bun:test";
import { assembled, dataOf, openRouter, ProviderError } from "../../src/driver/openrouter.ts";

const top = { id: "gen-1", provider: "Crusoe", model: "deepseek/deepseek-v4.1-flash", created: 1 };
const usage = {
  prompt_tokens: 900,
  completion_tokens: 40,
  total_tokens: 940,
  cost: 0.0012,
  prompt_tokens_details: { cached_tokens: 800 },
  completion_tokens_details: { reasoning_tokens: 30 },
};
const piece = (delta: object, more: object = {}): object => ({
  ...top,
  object: "chat.completion.chunk",
  choices: [{ index: 0, delta, finish_reason: null, ...more }],
});
const whole = (message: object, finish: string, more: object = {}): object => ({
  ...top,
  object: "chat.completion",
  choices: [{ index: 0, finish_reason: finish, message: { role: "assistant", ...message } }],
  usage,
  ...more,
});

/** The pieces as a stream's bytes: keep-alive comments among them, CRLF line ends, cut every `cut` bytes. */
function streamOf(pieces: readonly object[], cut: number): ReadableStream<Uint8Array> {
  const text = [
    ": OPENROUTER PROCESSING\r\n\r\n",
    ...pieces.map((one) => `data: ${JSON.stringify(one)}\r\n\r\n: OPENROUTER PROCESSING\r\n\r\n`),
    "data: [DONE]\r\n\r\n",
  ].join("");
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream({
    start(controller) {
      for (let at = 0; at < bytes.length; at += cut) {
        controller.enqueue(bytes.slice(at, at + cut));
      }
      controller.close();
    },
  });
}

const cases: { name: string; model?: string; pieces: object[]; unstreamed: object }[] = [
  {
    name: "reasoning and text in pieces, usage on the last",
    pieces: [
      piece({ role: "assistant", content: "", reasoning: "Lo" }),
      piece({ reasoning: "oking — “é” 🌱\n" }),
      piece({ content: "Hel" }),
      piece({ content: "lo." }),
      piece({}, { finish_reason: "stop", native_finish_reason: "stop" }),
      { ...piece({}, { finish_reason: "stop" }), usage },
    ],
    unstreamed: whole({ content: "Hello.", reasoning: "Looking — “é” 🌱\n" }, "stop"),
  },
  {
    name: "two calls, their arguments cut mid-escape and interleaved, ids and names in their first pieces only",
    pieces: [
      piece({ reasoning: "Two reads." }),
      piece({ tool_calls: [{ index: 0, id: "call_a", type: "function", function: { name: "read", arguments: "" } }] }),
      piece({ tool_calls: [{ index: 0, function: { arguments: '{"path":"a\\' } }] }),
      piece({
        tool_calls: [{ index: 1, id: "call_b", type: "function", function: { name: "shell", arguments: "{" } }],
      }),
      piece({ tool_calls: [{ index: 0, function: { arguments: 'n.txt"}' } }] }),
      piece({ tool_calls: [{ index: 1, function: { arguments: '"command":"ls"}' } }] }),
      { ...piece({}, { finish_reason: "tool_calls" }), usage },
    ],
    unstreamed: whole(
      {
        content: null,
        reasoning: "Two reads.",
        tool_calls: [
          { id: "call_a", type: "function", function: { name: "read", arguments: '{"path":"a\\n.txt"}' } },
          { id: "call_b", type: "function", function: { name: "shell", arguments: '{"command":"ls"}' } },
        ],
      },
      "tool_calls",
    ),
  },
  {
    name: "a call whose arguments are no JSON, kept as written",
    pieces: [
      piece({ tool_calls: [{ index: 0, id: "c", type: "function", function: { name: "read", arguments: "{pa" } }] }),
      piece({ tool_calls: [{ index: 0, function: { arguments: "th:" } }] }),
      { ...piece({}, { finish_reason: "tool_calls" }), usage },
    ],
    unstreamed: whole(
      { content: "", tool_calls: [{ id: "c", type: "function", function: { name: "read", arguments: "{path:" } }] },
      "tool_calls",
    ),
  },
  {
    name: "a reply cut for length",
    pieces: [piece({ reasoning: "on and on" }), { ...piece({}, { finish_reason: "length" }), usage }],
    unstreamed: whole({ content: "", reasoning: "on and on" }, "length"),
  },
  {
    name: "encrypted reasoning in pieces by index, sent back as one",
    model: "openai/gpt-6-luna",
    pieces: [
      piece({ reasoning_details: [{ type: "reasoning.encrypted", index: 0, id: "rs_1", data: "gAAA" }] }),
      piece({ reasoning_details: [{ type: "reasoning.encrypted", index: 0, data: "BBBB", format: "openai-v1" }] }),
      piece({ content: "Filed." }),
      { ...piece({}, { finish_reason: "stop" }), usage },
    ],
    unstreamed: whole(
      {
        content: "Filed.",
        reasoning: null,
        reasoning_details: [
          { type: "reasoning.encrypted", index: 0, id: "rs_1", data: "gAAABBBB", format: "openai-v1" },
        ],
      },
      "stop",
    ),
  },
];

for (const one of cases) {
  test(`streamed, then put together: ${one.name}`, async () => {
    const route = openRouter({ model: one.model ?? top.model, ignore: [] });
    for (const cut of [1, 7, 4096]) {
      const pieces: unknown[] = [];
      for await (const data of dataOf(streamOf(one.pieces, cut))) {
        if (data !== "[DONE]") {
          pieces.push(JSON.parse(data));
        }
      }
      const { answer, finished } = assembled(pieces);
      expect(finished).toBe(true);
      expect(route.fromWire(answer)).toEqual(route.fromWire(one.unstreamed));
      expect(route.usedBy(answer)).toEqual(route.usedBy(one.unstreamed));
    }
  });
}

test("an error part-way is the failure, or the refusal, an unstreamed answer's error is", () => {
  const route = openRouter({ model: top.model, ignore: [] });
  const failing = (error: object): unknown => {
    const { answer, finished } = assembled([
      piece({ reasoning: "Starting" }),
      { ...piece({}, { finish_reason: "error" }), error },
    ]);
    expect(finished).toBe(true);
    try {
      return route.fromWire(answer);
    } catch (thrown) {
      return thrown;
    }
  };
  const failed = failing({ code: 502, message: "Provider disconnected unexpectedly" });
  expect(failed).toBeInstanceOf(ProviderError);
  expect(failed).toMatchObject({ status: 502 });
  expect(failing({ code: 403, message: "no", metadata: { error_type: "refusal" } })).toMatchObject({ kind: "refused" });
  // (OpenAI's flagged prompt, as it comes: a 400 with its words and no field saying a refusal)
  const flagged =
    "Invalid prompt: your prompt was flagged as potentially violating our usage policy. Please try again with a different prompt";
  expect(failing({ code: 400, message: flagged })).toMatchObject({ kind: "refused" });
  // (a stream with pieces but no finish is no reply: unfinished, so sent again)
  expect(assembled([piece({ reasoning: "Star" })]).finished).toBe(false);
});
