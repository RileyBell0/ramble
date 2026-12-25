/**
 * The embedder: texts made into vectors by a small model behind Ollama's `/api/embed`, for learning's vectors and the
 * curator's search by meaning. Its address comes from the environment (`HARNESS_EMBED_URL`). A run does not start
 * without one that answers: it would go on with no vectors and say nothing.
 */

/** The model every run embeds with: vectors of two models cannot be compared. */
export const EMBED_MODEL = "qwen3-embedding:0.6b";
/** The window sent with every call. (Ollama's default cuts longer texts silently.) */
const WINDOW = 32_768;
/** Texts a call. */
const BATCH = 32;
/** Seconds a call may take. (One long text whole is given longer.) */
const TIMEOUT_S = 120;
/** Ollama's answer to a text longer than the window when nothing may be cut. */
const OVER_WINDOW = /exceeds the context length|context length|input length/i;

import { type Heard, ridden, usedLocally } from "./driver.ts";

type Answer = Readonly<{ embeddings: number[][]; prompt_eval_count?: number | null }>;

type Embedder = Readonly<{
  model: string;
  /** each text's vector, in order */
  embed: (texts: readonly string[], stop: AbortSignal) => Promise<number[][]>;
  /** one text whole within the window and the tokens it read; null where it is longer than the window */
  embedWhole: (text: string, stop: AbortSignal) => Promise<{ vector: number[]; tokens: number } | null>;
}>;

/** Seconds the embedder is given to answer before a run starts. */
const CHECK_S = 3;

/** Why a run may not start for want of an embedder, in one line; null: one is set, answers and holds the model. */
export async function embedderFault(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<string | null> {
  const how = `To start a local one: \`ollama serve\`, and \`ollama pull ${EMBED_MODEL}\` if the model is missing.`;
  const url = (env["HARNESS_EMBED_URL"] ?? "").trim().replace(/\/+$/, "");
  if (url === "") {
    return `a live run with memory needs an embedder, and none is set: set HARNESS_EMBED_URL to one that answers. ${how}`;
  }
  const said = (error: unknown): string =>
    (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim().slice(0, 200) || "no answer";
  let why: string | null;
  try {
    const reply = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(CHECK_S * 1000) });
    if (!reply.ok) {
      why = `an error, HTTP ${reply.status}`;
    } else {
      const tags = (await reply.json()) as { models?: { name?: string; model?: string }[] }; // cast: Ollama's list, read for two fields
      // (a name without a tag is Ollama's ":latest")
      const tagged = (name: string): string => (name.includes(":") ? name : `${name}:latest`);
      const held = (tags.models ?? []).some((one) =>
        [one.name, one.model].some((name) => typeof name === "string" && tagged(name) === tagged(EMBED_MODEL)),
      );
      why = held ? null : `no ${EMBED_MODEL} (the model is missing)`;
    }
  } catch (error) {
    why = `no answer (${said(error)})`;
  }
  return why === null
    ? null
    : `the embedder could not be reached (HARNESS_EMBED_URL): ${url} gave ${why}. Nothing was started and no model was called. ${how}`;
}

/** The embedder at the environment's address, or null where none is set; `heard` is told of each call answered. */
export function embedderFromEnv(heard?: Heard): Embedder | null {
  const url = (process.env["HARNESS_EMBED_URL"] ?? "").replace(/\/+$/, "");
  return url === "" ? null : embedderAt(url, EMBED_MODEL, heard);
}

function embedderAt(url: string, model = EMBED_MODEL, heard?: Heard): Embedder {
  /**
   * One call, sent until it is answered (`ridden`). `read` makes what the call gives of the answer; `overWindow`,
   * where given, is what a text too long for the window gives. A send under way at the run's stop is let finish,
   * since a region being written waits on its vectors.
   */
  const called = <T>(
    body: unknown,
    seconds: number,
    read: (answer: Answer) => T,
    stop: AbortSignal,
    overWindow?: T,
  ): Promise<T> =>
    ridden<T>(
      async () => {
        const began = Date.now();
        const got = await fetch(`${url}/api/embed`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(seconds * 1000),
        });
        const took = (): { startedAt: number; seconds: number } => ({
          startedAt: began / 1000,
          seconds: (Date.now() - began) / 1000,
        });
        if (!got.ok) {
          const said = await got.text();
          // (a text longer than the window is no failure of the call, but it is recorded as turned down)
          if (overWindow !== undefined && got.status === 400 && OVER_WINDOW.test(said)) {
            return {
              answer: overWindow,
              line: { ...took(), model, error: "the text is longer than the embedder's window" },
            };
          }
          throw Object.assign(new Error(`HTTP Error ${got.status}: ${got.statusText} ${said.slice(0, 200)}`.trim()), {
            status: got.status,
          });
        }
        const answer = (await got.json()) as Answer; // cast: the embedder's reply, as it answers
        return { answer: read(answer), line: { ...took(), used: usedLocally(model, answer.prompt_eval_count ?? 0) } };
      },
      { stop, model, ...(heard === undefined ? {} : { heard }) },
    );
  return {
    model,
    async embed(texts, stop) {
      const vectors: number[][] = [];
      for (let start = 0; start < texts.length; start += BATCH) {
        const batch = await called(
          { model, input: texts.slice(start, start + BATCH), options: { num_ctx: WINDOW } },
          TIMEOUT_S,
          (answer) => {
            // (an answer short of a vector fails the call)
            if (answer.embeddings.length !== Math.min(BATCH, texts.length - start)) {
              throw new Error("the embedder gave no vector");
            }
            return answer.embeddings;
          },
          stop,
        );
        vectors.push(...batch);
      }
      return vectors;
    },
    embedWhole(text, stop) {
      return called<{ vector: number[]; tokens: number } | null>(
        { model, input: text, truncate: false, options: { num_ctx: WINDOW } },
        Math.max(TIMEOUT_S, 900),
        (answer) => {
          const vector = answer.embeddings[0];
          if (vector === undefined) {
            throw new Error("the embedder gave no vector");
          }
          return { vector, tokens: answer.prompt_eval_count ?? 0 };
        },
        stop,
        null,
      );
    },
  };
}
