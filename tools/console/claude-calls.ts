/**
 * Every Claude call made with an API key goes through here: those of each run (a process of its own, given this address
 * as `HARNESS_CLAUDE_URL`) and the console's own. FOR: the account's limit on calls at once holds across processes only
 * where one place sees them all. The keys stay here, and no run is given one; and when the first key's credit runs out,
 * the second is taken, so a chat does not stop half-way.
 *
 * A busy answer goes back to the run, whose driver does the waiting. Here it only keeps that model's other calls from
 * being sent until the time the answer names.
 */

import { retryAfter } from "../../src/driver/driver.ts";

/** Calls at once, all runs together: set it to what your account allows, or lower. */
const AT_ONCE = 24;
const API = "https://api.anthropic.com";
/** The longest one busy answer holds its model's calls, in seconds: the limits are a minute's worth. */
const HELD_AT_MOST = 60;
/** The connection's own headers, and the credentials: not passed on. */
const NOT_SENT = ["host", "connection", "content-length", "transfer-encoding", "accept-encoding", "x-api-key"];
/** The body goes back decoded, so what was said of its encoding and length no longer holds. */
const NOT_GIVEN_BACK = ["content-encoding", "content-length", "transfer-encoding", "connection"];

type Waiting = Readonly<{ model: string; ahead: boolean; go: () => void }>;

export function claudeCalls({
  keys,
  upstream = API,
  atOnce = AT_ONCE,
}: {
  keys: readonly string[];
  upstream?: string;
  atOnce?: number;
}) {
  // (part of the address, so that nothing else on this machine can spend on the keys)
  const secret = crypto.randomUUID();
  let using = 0;
  let out = 0;
  const waiting: Waiting[] = [];
  /** until when each model's calls are held, after a busy answer */
  const held = new Map<string, number>();

  function sendNext(): void {
    while (out < atOnce) {
      const may = (one: Waiting): boolean => (held.get(one.model) ?? 0) <= Date.now();
      const next = waiting.find((one) => one.ahead && may(one)) ?? waiting.find(may);
      if (next === undefined) {
        return;
      }
      waiting.splice(waiting.indexOf(next), 1);
      out += 1;
      next.go();
    }
  }
  /** A call's turn. -> what ends it, once, however often it is called (null: the call was given up while it waited) */
  function turn(model: string, ahead: boolean, signal: AbortSignal): Promise<(() => void) | null> {
    return new Promise((give) => {
      let ended = false;
      const end = (): void => {
        if (!ended) {
          ended = true;
          out -= 1;
          sendNext();
        }
      };
      const one: Waiting = { model, ahead, go: () => give(end) };
      const giveUp = (): void => {
        const at = waiting.indexOf(one);
        if (at >= 0) {
          waiting.splice(at, 1);
          give(null);
        }
      };
      waiting.push(one);
      signal.addEventListener("abort", giveUp);
      if (signal.aborted) {
        giveUp();
      }
      sendNext();
    });
  }
  function hold(model: string, seconds: number): void {
    const ms = Math.min(seconds, HELD_AT_MOST) * 1000;
    held.set(model, Math.max(held.get(model) ?? 0, Date.now() + ms));
    setTimeout(sendNext, ms + 1);
  }

  /** the call sent on the key in use, and again on the next where that one's credit is spent */
  async function send(to: string, request: Request, body: string): Promise<Response> {
    for (;;) {
      const on = using;
      const headers = new Headers(request.headers);
      for (const name of [...NOT_SENT, "authorization"]) {
        headers.delete(name);
      }
      headers.set("x-api-key", keys[on] ?? "");
      const reply = await fetch(to, { method: request.method, headers, body, signal: request.signal });
      if ((reply.status !== 400 && reply.status !== 402) || on + 1 >= keys.length) {
        return reply;
      }
      const said = await reply.text();
      if (!creditSpent(said)) {
        return new Response(said, reply);
      }
      // (calls out together each hear it: the first to, moves on)
      if (using === on) {
        using += 1;
        console.log("Claude: the credit on ANTHROPIC_API_KEY is spent, so calls go on ANTHROPIC_API_KEY_2 from here");
      }
    }
  }

  async function passOn(request: Request): Promise<Response> {
    const { pathname, search } = new URL(request.url);
    if (!pathname.startsWith(`/${secret}/`)) {
      return new Response("not from this console", { status: 403 });
    }
    if (keys.length === 0) {
      return failed(401, "no ANTHROPIC_API_KEY is set where the console was started");
    }
    const body = await request.text();
    const { model = "" } = JSON.parse(body) as { model?: string }; // cast: the API's own request, read for one field
    const came = Date.now();
    // (the speaker's calls name no step: someone is waiting on them, so they go ahead of the rest)
    const end = await turn(model, !request.headers.has("x-harness-step"), request.signal);
    if (end === null) {
      return new Response(null, { status: 499 });
    }
    const waited = Date.now() - came;
    try {
      const reply = await send(`${upstream}${pathname.slice(secret.length + 1)}${search}`, request, body);
      if (reply.status === 429) {
        hold(model, retryAfter(reply.headers, Date.now()) ?? 1);
      }
      const headers = new Headers(reply.headers);
      for (const name of NOT_GIVEN_BACK) {
        headers.delete(name);
      }
      headers.set("x-harness-waited-ms", String(waited));
      return new Response(reply.body === null ? null : endingWith(reply.body, end), { status: reply.status, headers });
    } catch (error) {
      end();
      return failed(502, `Claude could not be reached: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // (a call may wait its turn and then take minutes, so no connection is cut for being quiet)
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 0, fetch: passOn });
  return { url: `http://127.0.0.1:${server.port}/${secret}`, stop: () => server.stop(true) };
}

const failed = (status: number, message: string): Response =>
  Response.json({ type: "error", error: { type: "api_error", message } }, { status });

/** Whether a refusal says the account has no credit left: the documented `billing_error`, or the 400 seen in use. */
function creditSpent(said: string): boolean {
  try {
    const { error } = JSON.parse(said) as { error?: { type?: string; message?: string } }; // cast: the API's error body
    return error?.type === "billing_error" || /credit balance is too low/i.test(error?.message ?? "");
  } catch {
    return false;
  }
}

/** A reply's body as it comes, `end` called when it is over: read to its end, dropped, or let go by whoever asked. */
function endingWith(body: ReadableStream<Uint8Array>, end: () => void): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const { value, done } = await reader.read();
          if (done) {
            end();
            controller.close();
          } else {
            controller.enqueue(value);
          }
        } catch (error) {
          end();
          controller.error(error);
        }
      },
      async cancel() {
        end();
        await reader.cancel().catch(() => undefined);
      },
    },
    // (read only as it is asked for, so a reply let go reaches `cancel`)
    { highWaterMark: 0 },
  );
}
