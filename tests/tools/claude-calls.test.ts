/** The console's one place for Claude calls (`tools/console/claude-calls.ts`), against a stand-in for the API. */

import { afterEach, expect, test } from "bun:test";
import { claudeCalls } from "../../tools/console/claude-calls.ts";

const open: { stop: () => unknown }[] = [];
afterEach(() => {
  for (const one of open.splice(0)) {
    one.stop();
  }
});

type Seen = { key: string | null; text: string; answer: (reply: Response) => void };

/** The API stood in for: each call is held until the test answers it. */
function standIn(keys: string[], atOnce = 24) {
  const seen: Seen[] = [];
  const api = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const { text } = (await request.json()) as { text: string }; // cast: this test's own request
      return new Promise<Response>((answer) => {
        seen.push({ key: request.headers.get("x-api-key"), text, answer });
      });
    },
  });
  const calls = claudeCalls({ keys, upstream: `http://127.0.0.1:${api.port}`, atOnce });
  open.push(calls, { stop: () => api.stop(true) });
  const ask = (
    text: string,
    { step, model = "m", signal }: { step?: string; model?: string; signal?: AbortSignal } = {},
  ) =>
    fetch(`${calls.url}/v1/messages`, {
      method: "POST",
      body: JSON.stringify({ model, text }),
      headers: step === undefined ? {} : { "x-harness-step": step },
      ...(signal === undefined ? {} : { signal }),
    });
  return { seen, ask, url: calls.url };
}
async function until(is: () => boolean): Promise<void> {
  for (let n = 0; !is(); n += 1) {
    if (n > 300) {
      throw new Error("it never came");
    }
    await Bun.sleep(5);
  }
}

test("no more than so many at once, the speaker's ahead of the rest, and a reply let go frees its place", async () => {
  const { seen, ask } = standIn(["k"], 1);
  const letGo = new AbortController();
  const first = ask("first", { step: "learning", signal: letGo.signal });
  await until(() => seen.length === 1);
  const second = ask("second", { step: "learning" });
  await Bun.sleep(20);
  const speaker = ask("speaker");
  await Bun.sleep(20);
  expect(seen.map((one) => one.text)).toEqual(["first"]);

  // (a stream that never ends: its place is held until whoever asked lets it go)
  seen[0]?.answer(
    new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode("data: 1\n\n")) })),
  );
  await (await first).body?.getReader().read();
  await Bun.sleep(20);
  expect(seen).toHaveLength(1);
  letGo.abort();
  await until(() => seen.length === 2);
  expect(seen[1]?.text).toBe("speaker");
  seen[1]?.answer(new Response("hello"));
  expect(await (await speaker).text()).toBe("hello");
  await until(() => seen.length === 3);
  seen[2]?.answer(new Response("done"));
  expect(Number((await second).headers.get("x-harness-waited-ms"))).toBeGreaterThan(20);
});

test("a key whose credit is spent gives way to the second, for good; any other refusal goes back as it is", async () => {
  const { seen, ask } = standIn(["one", "two"]);
  const refusal = (message: string) =>
    Response.json({ type: "error", error: { type: "invalid_request_error", message } }, { status: 400 });
  const wrong = ask("wrong");
  await until(() => seen.length === 1);
  seen[0]?.answer(refusal("max_tokens is too large"));
  expect((await wrong).status).toBe(400);
  expect(await (await wrong).text()).toContain("max_tokens is too large");

  const spent = ask("spent");
  await until(() => seen.length === 2);
  seen[1]?.answer(refusal("Your credit balance is too low to access the Anthropic API."));
  await until(() => seen.length === 3);
  seen[2]?.answer(new Response("paid"));
  expect(await (await spent).text()).toBe("paid");
  const after = ask("after");
  await until(() => seen.length === 4);
  seen[3]?.answer(new Response("ok"));
  await after;
  expect(seen.map((one) => one.key)).toEqual(["one", "one", "two", "two"]);
});

test("a busy answer goes back, and holds that model's calls and no other's", async () => {
  const { seen, ask } = standIn(["k"]);
  const busy = ask("busy");
  await until(() => seen.length === 1);
  seen[0]?.answer(new Response("{}", { status: 429, headers: { "retry-after-ms": "250" } }));
  expect((await busy).status).toBe(429);
  const held = ask("held");
  const other = ask("other", { model: "n" });
  await until(() => seen.length === 2);
  expect(seen[1]?.text).toBe("other");
  await until(() => seen.length === 3);
  for (const one of seen.slice(1)) {
    one.answer(new Response("ok"));
  }
  expect(Number((await held).headers.get("x-harness-waited-ms"))).toBeGreaterThan(200);
  await other;
});

test("nothing is passed on from an address without the console's own secret", async () => {
  const { seen, url } = standIn(["k"]);
  const reply = await fetch(`${new URL(url).origin}/v1/messages`, { method: "POST", body: "{}" });
  expect(reply.status).toBe(403);
  expect(seen).toHaveLength(0);
});
