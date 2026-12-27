/**
 * The driver: the one part that knows which model it is talking to. Everything else is given a `Model`, a function
 * from a request to its reply.
 *
 *   route     one provider's way: the request in its form, sent once, and the answer read back (`openrouter.ts`,
 *             `claude.ts`)
 *   ladder    where the service failed, the request is sent again after a wait, longer each time (`ridden`, the one
 *             place anything is sent again)
 *   chain     where the model refused, it is asked once more, and then the fallback model is (`modelOf`)
 *
 * The run's log is told of each call: what it used, what it cost, and each time it was tried again.
 */

import { realMs } from "../lib/time-scale.ts";
import type { Reply } from "../shared/model.ts";
import type { Request, ToolSpec } from "../shared/request.ts";

/** A request in, the model's reply out. */
export type Model = (request: Request, stop: AbortSignal) => Promise<Reply>;

/** One provider's way, as plain functions. */
export type Route = Readonly<{
  /** The model asked. */
  model: string;
  /**
   * Our request in the provider's form. (Made afresh for each send, since a route may change it: Claude's strict
   * tools.)
   */
  toWire: (request: Request) => unknown;
  /**
   * The request sent once. Any failure that is not the service being busy rejects. A request once sent is let finish,
   * the run's stop included: it is paid for either way, and its answer is kept. `stop`: once it has come, a request
   * gone silent is given up sooner.
   */
  send: (wire: unknown, stop: AbortSignal) => Promise<Sent>;
  /** The answer read back. A call it cannot read is marked `unreadable`, never dropped. */
  fromWire: (answer: unknown) => Reply | Refused;
  /** A call to `tool` as this model writes one, to show it where it wrote one that could not be read. */
  example: (tool: string, args: Readonly<Record<string, unknown>>) => string;
  /** What an answer used and cost. */
  usedBy: (answer: unknown) => Used;
}>;

/** What a call to a service of our own used (the embedder, the state reader): tokens, and no money. */
export function usedLocally(model: string, tokens: number): Used {
  return { model, id: null, in: tokens, cacheRead: 0, cacheWrite: 0, out: 0, reasoning: null, usd: 0 };
}

/** What an answer used. A refusal is an answer too. */
export type Used = Readonly<{
  /** the model asked */
  model: string;
  /** the provider's own id for the answer, where it gave one */
  id: string | null;
  /** tokens of the request not read from a cache */
  in: number;
  /** tokens of the request read from a cache, and written to one */
  cacheRead: number;
  cacheWrite: number;
  /** tokens of the reply, its reasoning among them (`reasoning`: how many, where the provider says) */
  out: number;
  reasoning: number | null;
  /** its cost in US dollars; null: not known */
  usd: number | null;
  /** who served it, where the provider says */
  host?: string;
  /** seconds the request waited its turn at the console before it was sent on */
  queued?: number;
}>;

/**
 * What came of sending once: an answer (`first`: when its first piece came, in ms); the service busy, to be sent
 * again (`after`: the seconds it asks us to wait; `silent`: the stream had gone silent); or to be sent again at once,
 * made anew.
 */
export type Sent = Readonly<
  | { kind: "answer"; answer: unknown; first?: number }
  | { kind: "busy"; after?: number; why: string; silent?: boolean }
  | { kind: "again"; why: string }
>;

/** The model or its provider would not answer. */
export type Refused = Readonly<{ kind: "refused"; said: string }>;

/** Why Claude's API says it declined a request (`stop_details`): what sort of thing it took it for, and its own words. */
export type Declined = { category?: string | null; explanation?: string | null };
export const whyDeclined = (details: Declined | null | undefined): string =>
  `${details?.category ?? "no category"}${details?.explanation ? `: ${details.explanation}` : ""}`;

/** A refusal at the end of the chain. The run pauses on it, where it would fail on any other error (`lib/ended.ts`). */
export class RefusedError extends Error {
  override readonly name = "Refused";
}

/**
 * A request longer than the model takes. Told apart because the same request always meets the same answer, so it is
 * never sent again, and a step that can do without it (a memory's summary) goes on.
 */
export class TooLongError extends Error {
  override readonly name = "TooLong";
  constructor(
    message: string,
    /** the provider's status for it */
    readonly status: number | null = null,
  ) {
    super(message);
  }
}

/** How the providers say a request is over the model's window. */
export const TOO_LONG = /maximum context length|context length exceeded|context_length_exceeded|prompt is too long/i;

/** A route, and what is told of its calls and of each try again. */
export type Link = Readonly<{ route: Route; heard?: Heard; tried?: Tried }>;

/**
 * The `Model` a part is given: `primary` asked, and where it refuses, once more after the ladder's last wait; then
 * the same of `fallback`, where there is one. Refused to the end, it rejects (`RefusedError`).
 */
export function modelOf(primary: Link, fallback?: Link, ladder: readonly number[] = LADDER): Model {
  const chain = fallback === undefined ? [primary, primary] : [primary, primary, fallback, fallback];
  return async (request, stop) => {
    let refused = "";
    for (const [n, link] of chain.entries()) {
      // (a wait before the same model, none before the fallback)
      const wait = n === 0 ? 0 : link === chain[n - 1] ? (ladder.at(-1) ?? 0) : 0;
      stop.throwIfAborted();
      if (n > 0) {
        link.tried?.({ level: "call", try: n + 1, of: chain.length, why: refused, fault: "other", wait });
      }
      if (wait > 0) {
        await waited(wait, stop);
      }
      const read = await asked(link, request, stop, ladder);
      if (!("kind" in read)) {
        return { ...read, examples: examplesOf(link.route, request.tools) };
      }
      refused = read.said;
    }
    throw new RefusedError(refused);
  };
}

/**
 * One model asked until it answers or refuses. An answer that turns out to be no reply is a failure, but what it used
 * is recorded, since it was paid for.
 */
function asked(link: Link, request: Request, stop: AbortSignal, ladder: readonly number[]): Promise<Reply | Refused> {
  const { route } = link;
  return ridden<Reply | Refused>(
    async () => {
      for (;;) {
        stop.throwIfAborted();
        const began = Date.now();
        const wire = route.toWire(request);
        const sent = await route.send(wire, stop);
        if (sent.kind === "again") {
          continue;
        }
        if (sent.kind === "busy") {
          return { busy: sent };
        }
        const line = {
          startedAt: began / 1000,
          seconds: (Date.now() - began) / 1000,
          used: route.usedBy(sent.answer),
          sent: wire,
          answer: sent.answer,
          ...(sent.first === undefined ? {} : { firstAt: sent.first / 1000 }),
        };
        try {
          const read = route.fromWire(sent.answer);
          return { answer: read, line: "kind" in read ? { ...line, refused: read.said } : line };
        } catch (error) {
          return { failed: error, line };
        }
      }
    },
    { stop, model: route.model, ladder, ...link },
  );
}

/** Told as a call begins, it gives back what is told how it ended. */
export type Heard = () => HeardEnd;

/**
 * How a call ended: when it began and the seconds it took; for an answer, what it used, and a model's request and
 * answer as they went; for a failure, what it failed on.
 */
export type HeardEnd = (
  call: Readonly<{
    startedAt: number;
    seconds: number;
    /** the model asked, where `used` does not say */
    model?: string;
    used?: Used;
    sent?: unknown;
    answer?: unknown;
    /** what the provider said, where it refused */
    refused?: string;
    /** what the call failed on */
    error?: string;
    /** each busy answer waited out before it */
    waits?: readonly Wait[];
    /** when the answer's first piece came */
    firstAt?: number;
  }>,
) => void;

/** A busy answer waited out: how long, and what the provider said. */
type Wait = Readonly<{ seconds: number; why: string }>;

/**
 * What a try was given up on: a stream gone silent, a busy or failing service, a dropped connection, a request that
 * took too long, or anything else.
 */
type Fault = "silence" | "busy" | "dropped" | "timeout" | "other";

/**
 * A try given up, and the next to come: which it is (`try`, of at most `of`), why, and the seconds before it.
 * `level`: the same call going on (`request`), or a new one (`call`).
 */
export type Again = Readonly<{
  level: "request" | "call";
  try: number;
  of: number;
  why: string;
  fault: Fault;
  wait: number;
}>;

/** Told of each try as it is given up. */
export type Tried = (again: Again) => void;

/** An error in words. */
export const said = (error: unknown): string =>
  error instanceof Error ? `${error.name === "Error" ? "" : `${error.name}: `}${error.message}` : String(error);

/** A call still busy at its last send. */
class BusyError extends Error {
  override readonly name = "Busy";
  constructor(
    message: string,
    readonly fault: "silence" | "busy",
  ) {
    super(message);
  }
}

/** Bun's and Node's codes for a connection that failed or dropped. */
export const CONNECTION_CODES: ReadonlySet<string> = new Set([
  "ConnectionRefused",
  "ConnectionClosed",
  "ECONNRESET",
  "ECONNREFUSED",
  "ECONNABORTED",
  "ETIMEDOUT",
  "EPIPE",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "EAI_AGAIN",
  "UND_ERR_SOCKET",
]);

/**
 * What went wrong with the service, by the error; null: nothing did (the request was turned down, the answer could
 * not be read, or the fault is ours).
 */
function faultOf(error: unknown): Exclude<Fault, "other"> | null {
  if (error instanceof BusyError) {
    return error.fault;
  }
  const status = (error as { status?: unknown } | null)?.status; // cast: read for one field
  if (typeof status === "number") {
    return status === 408 || status === 429 || status >= 500 ? "busy" : null;
  }
  const code = (error as { code?: unknown } | null)?.code; // cast: read for one field
  if (typeof code === "string" && CONNECTION_CODES.has(code)) {
    return "dropped";
  }
  return error instanceof Error && error.name === "TimeoutError" ? "timeout" : null;
}

/**
 * Whether carrying on a run that failed on `error` is likely to get past it: likely for a fault of the service,
 * unlikely for a request turned down, which would be turned down again.
 */
export function mendsOnCarryOn(error: unknown): "likely" | "unlikely" | "unknown" {
  if (faultOf(error) !== null) {
    return "likely";
  }
  const status = (error as { status?: unknown } | null)?.status; // cast: read for one field
  return typeof status === "number" && status >= 400 && status < 500 ? "unlikely" : "unknown";
}

/** The wait a busy answer asks for, in seconds; null: it asks for none. */
export function retryAfter(headers: Headers, now: number): number | null {
  const ms = Number.parseFloat(headers.get("retry-after-ms") ?? "");
  if (!Number.isNaN(ms)) {
    return Math.max(0, ms / 1000);
  }
  const raw = headers.get("retry-after");
  if (raw === null) {
    return null;
  }
  const seconds = Number.parseFloat(raw);
  if (!Number.isNaN(seconds)) {
    return Math.max(0, seconds);
  }
  const date = Date.parse(raw);
  return Number.isNaN(date) ? null : Math.max(0, (date - now) / 1000);
}

/**
 * The waits before each send again of one call, in seconds: short ones for a rate limit or a moment's overload,
 * longer ones to ride out some minutes of outage, and one last short one. (A provider that asks for a wait of its own
 * is given that instead.)
 */
export const LADDER: readonly number[] = [2, 5, 15, 20, 40, 80, 160, 10];

/**
 * How many of those waits a stalled send (silent, or too long) goes through before the last: waiting longer does not
 * mend one, and each try already takes minutes.
 */
const SHORT = 3;

/**
 * One send, as `ridden` is told of it: an answer; the service busy; or a failure, thrown, or given as `failed` where
 * an answer came that is no reply.
 */
export type Try<T> = Readonly<
  | { answer: T; line: Line }
  | { busy: Readonly<{ after?: number; why: string; silent?: boolean }> }
  | { failed: unknown; line?: Line }
>;

/** What is recorded of the send that ended a call. */
type Line = Omit<Parameters<HeardEnd>[0], "waits">;

/**
 * One call, sent until it is answered. A fault of the service climbs the whole ladder, a stalled send only its first
 * waits, and any other failure is tried once more. A request longer than the model takes is never sent again. Past
 * the last wait the failure is thrown as it came. The run's stop ends a wait at once, and nothing more is sent.
 *
 * The log has one line for a call through its busy answers, and a new one after a failure; every line begun is ended.
 */
export async function ridden<T>(
  send: () => Promise<Try<T>>,
  o: Readonly<{ stop: AbortSignal; model: string; heard?: Heard; tried?: Tried; ladder?: readonly number[] }>,
): Promise<T> {
  const { stop, model, heard, tried, ladder = LADDER } = o;
  let rung = 0;
  // (the call's line, while it is open)
  let open: { end: HeardEnd | undefined; began: number; waits: Wait[] } | null = null;
  const end = (line: Line | undefined, error?: unknown): void => {
    if (open === null) {
      return;
    }
    const { end: told, began, waits } = open;
    open = null;
    told?.({
      ...(line ?? { startedAt: began / 1000, seconds: (Date.now() - began) / 1000, model }),
      ...(error === undefined ? {} : { error: said(error) }),
      ...(waits.length === 0 ? {} : { waits }),
    });
  };
  for (let sends = 1; ; sends += 1) {
    if (stop.aborted) {
      end(undefined, stop.reason);
      stop.throwIfAborted();
    }
    open ??= { end: heard?.(), began: Date.now(), waits: [] };
    let got: Try<T>;
    try {
      got = await send();
    } catch (error) {
      got = { failed: error };
    }
    if ("answer" in got) {
      end(got.line);
      return got.answer;
    }
    const busy = "busy" in got ? got.busy : null;
    const line = "failed" in got ? got.line : undefined;
    const silent = busy?.silent === true ? "silence" : "busy";
    const failure =
      "failed" in got ? got.failed : new BusyError(`still busy after ${sends} sends: ${busy?.why ?? ""}`, silent);
    const fault = faultOf(failure);
    const stalled = fault === "silence" || fault === "timeout";
    const at =
      stop.aborted || failure instanceof TooLongError
        ? ladder.length
        : fault === null || (stalled && rung >= SHORT)
          ? Math.max(rung, ladder.length - 1)
          : rung;
    const wait = ladder[at];
    if (wait === undefined) {
      // (stopped while the service was busy: the stop is what ended it)
      const thrown = stop.aborted && busy !== null ? stop.reason : failure;
      end(line, thrown);
      throw thrown;
    }
    const seconds = busy?.after ?? wait;
    const why = busy?.why ?? (failure instanceof Error ? failure.message : String(failure));
    if (busy !== null) {
      open.waits.push({ seconds, why });
    } else {
      end(line, failure);
    }
    rung = at + 1;
    tried?.({
      level: busy !== null ? "request" : "call",
      try: sends + 1,
      of: ladder.length + 1,
      why,
      fault: fault ?? "other",
      wait: seconds,
    });
    await waited(seconds, stop);
  }
}

/** A call to each of these tools as this route's model writes one, by the tool's name. */
export function examplesOf(route: Route, tools: readonly ToolSpec[]): Record<string, string> {
  return Object.fromEntries(tools.map((tool) => [tool.name, route.example(tool.name, argsExample(tool.parameters))]));
}

/**
 * A tool's required arguments, each a stand-in of its kind: its name in angle brackets for text, the first of its
 * listed values, or 1, true, [] or {}.
 */
function argsExample(parameters: unknown): Record<string, unknown> {
  const schema = (typeof parameters === "object" && parameters !== null ? parameters : {}) as Record<string, unknown>; // cast: a JSON schema
  const properties = (schema["properties"] ?? {}) as Record<string, Record<string, unknown>>; // cast: as above
  const required = Array.isArray(schema["required"]) ? (schema["required"] as string[]) : []; // cast: names, as above
  const standIn = (name: string, field: Record<string, unknown>): unknown => {
    if (Array.isArray(field["enum"]) && field["enum"].length > 0) {
      return field["enum"][0];
    }
    const type = Array.isArray(field["type"]) ? field["type"][0] : field["type"];
    switch (type) {
      case "integer":
      case "number":
        return 1;
      case "boolean":
        return true;
      case "array":
        return [];
      case "object":
        return {};
      default:
        return `<${name}>`;
    }
  };
  return Object.fromEntries(required.map((name) => [name, standIn(name, properties[name] ?? {})]));
}

/** A wait that the stop ends at once, one that had already come included. */
export function waited(seconds: number, stop: AbortSignal): Promise<void> {
  if (stop.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const stopped = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      stop.removeEventListener("abort", stopped);
      resolve();
    }, realMs(seconds));
    stop.addEventListener("abort", stopped, { once: true });
  });
}
