/**
 * A stop and the calls under way (`src/driver/driver.ts`): a call in flight when the stop comes still gives back its
 * reply; a call begun after the stop is never sent; a route answering busy, stopped in its wait, sends nothing more,
 * its line ended. On a fake route.
 */
import { expect, test } from "bun:test";
import { modelOf, type Route, type Sent, usedLocally } from "../../src/driver/driver.ts";
import type { Reply } from "../../src/shared/model.ts";
import type { Request } from "../../src/shared/request.ts";

const request: Request = { messages: [{ role: "user", kind: "turn", content: "hello" }], tools: [] };
const reply: Reply = { reasoning: "", text: "finished", calls: [] };

/** A route whose every send is `send`, counted. */
function routeOf(send: () => Promise<Sent>): Route & { sends: () => number } {
  let sends = 0;
  return {
    model: "fake-model",
    toWire: (one) => one,
    send: () => {
      sends += 1;
      return send();
    },
    fromWire: (answer) => answer as Reply, // cast: the fake's answer is a reply already
    example: () => "",
    usedBy: () => usedLocally("fake-model", 0),
    sends: () => sends,
  };
}

test("a call in flight at the stop finishes and gives its reply; one begun after the stop is not sent", async () => {
  const route = routeOf(async () => {
    await Bun.sleep(60);
    return { kind: "answer", answer: reply };
  });
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 10);
  expect(await modelOf({ route })(request, stop.signal)).toMatchObject({ text: "finished" });
  expect(route.sends()).toBe(1);

  await expect(modelOf({ route })(request, stop.signal)).rejects.toThrow();
  expect(route.sends()).toBe(1);
});

test("a route answering busy, stopped during its wait, sends nothing more", async () => {
  const route = routeOf(async () => ({ kind: "busy", why: "503" }));
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 20);
  const began = Date.now();
  // (its line is ended with the stop's reason, never left open)
  const lines: unknown[] = [];
  await expect(
    modelOf({ route, heard: () => (call) => lines.push(call.error) }, undefined, [30])(request, stop.signal),
  ).rejects.toThrow();
  expect(route.sends()).toBe(1);
  expect(Date.now() - began).toBeLessThan(5_000); // the 30 s wait ended at the stop
  expect(lines).toHaveLength(1);
  expect(String(lines[0])).toContain("abort");
});

test("each busy answer waited out is on the call's line: its wait as the provider asked, else the ladder's", async () => {
  const answers: Sent[] = [
    { kind: "busy", why: "OpenRouter answered 429", after: 0.01 },
    { kind: "busy", why: "OpenRouter answered 503" },
    { kind: "answer", answer: reply },
  ];
  const route = routeOf(async () => answers.shift() ?? { kind: "answer", answer: reply });
  let line: unknown = null;
  await modelOf(
    {
      route,
      heard: () => (call) => {
        line = call.waits;
      },
    },
    undefined,
    [0.02, 0.05],
  )(request, new AbortController().signal);
  expect(line).toEqual([
    { seconds: 0.01, why: "OpenRouter answered 429" },
    { seconds: 0.05, why: "OpenRouter answered 503" },
  ]);
});
