/**
 * An OK answer from OpenRouter that is no reply is a failure, never a reply with nothing in it
 * (`src/driver/openrouter.ts`, `fromWire`): an error body fails with its code as the status, a body with no choice
 * fails; a refusal is still a refusal. Read from the route's own functions: nothing is sent anywhere.
 */
import { expect, test } from "bun:test";
import { openRouter, ProviderError } from "../../src/driver/openrouter.ts";

test("an OK answer with an error or no choice fails; one with a refusal is still a refusal", () => {
  const route = openRouter({ model: "deepseek/deepseek-v4.1-flash", ignore: [] });
  const failure = (answer: unknown): unknown => {
    try {
      return route.fromWire(answer);
    } catch (error) {
      return error;
    }
  };

  const errored = failure({ error: { message: "upstream went away", code: 502 } });
  expect(errored).toBeInstanceOf(ProviderError);
  expect(errored).toMatchObject({ status: 502, message: "OpenRouter: upstream went away (502)" });

  expect(failure({ id: "gen-1", choices: [] })).toMatchObject({ message: "OpenRouter: a response with no choice" });

  expect(route.fromWire({ error: { message: "no", code: 403, metadata: { error_type: "refusal" } } })).toMatchObject({
    kind: "refused",
  });
});

test("encrypted reasoning goes back unchanged to the model that gave it, summary or none, and to no other", () => {
  const luna = openRouter({ model: "openai/gpt-6-luna", ignore: [] });
  // carried as the steps carry a reply (`shared/rounds.ts`): `reasoning` null where the reply had none readable
  const asked = (route: typeof luna, details: unknown[], summary: string | null): unknown => {
    const reply = luna.fromWire({
      choices: [{ message: { content: "", reasoning: summary, reasoning_details: details, tool_calls: [] } }],
    });
    const native = (reply as { native: unknown }).native;
    return (
      route.toWire({
        messages: [{ role: "assistant", content: "", reasoning: summary, calls: [], native }],
        tools: [],
      }) as { messages: unknown[] }
    ).messages[0];
  };
  const bare = [{ type: "reasoning.encrypted", data: "gAAAA..." }];
  expect(asked(luna, bare, null)).toEqual({ role: "assistant", content: "", reasoning_details: bare });
  // a summary goes once, among the details, not again as the `reasoning` string
  const summed = [{ type: "reasoning.summary", summary: "Counting boxes." }, ...bare];
  expect(asked(luna, summed, "Counting boxes.")).toEqual({ role: "assistant", content: "", reasoning_details: summed });
  // another model is sent no details, and the readable reasoning alone
  expect(asked(openRouter({ model: "deepseek/deepseek-v4.1-flash", ignore: [] }), summed, "Counting boxes.")).toEqual({
    role: "assistant",
    content: "",
    reasoning: "Counting boxes.",
  });
});
