/**
 * A short account of one part of what a model was sent, asked of Claude Haiku when the page's button is pressed (its
 * instructions are `summary.md`, read fresh each time) and kept beside the chat, in `summaries.jsonl`. It is kept by the
 * part's own text, so the same part in another call has it already.
 */

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { claude } from "../../src/driver/claude.ts";
import { modelOf } from "../../src/driver/driver.ts";
import { Refused, type Runs } from "./runs.ts";

const MODEL = "claude-haiku-5-5";
/** The wait before the one more try, in seconds: someone is waiting on it. */
const TRIES = [2];

type Kept = Readonly<{ of: string; at: number; summary: string }>;

export function createSummaries(runs: Runs) {
  /** those asked for and not back yet: a second press waits on the first */
  const making = new Map<string, Promise<string>>();
  const fileOf = (chat: string): string => join(runs.folderOf(chat), "..", "summaries.jsonl");
  const digest = (text: string): string => new Bun.CryptoHasher("sha256").update(text).digest("hex");

  /** the summary kept of a part (null: none) */
  function kept(chat: string, text: string): string | null {
    const file = fileOf(chat);
    if (!existsSync(file)) {
      return null;
    }
    const of = digest(text);
    const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
    return lines.map((line) => JSON.parse(line) as Kept).find((one) => one.of === of)?.summary ?? null; // cast: as `make` wrote it
  }

  async function ask(is: string, text: string): Promise<string> {
    const model = modelOf(
      { route: claude({ model: MODEL, effort: "low", cacheLife: "5m", cacheWhole: false, step: "console summary" }) },
      undefined,
      TRIES,
    );
    const instructions = readFileSync(join(import.meta.dir, "summary.md"), "utf8");
    const reply = await model(
      {
        messages: [
          { role: "system", kind: "instructions", content: instructions },
          { role: "user", kind: "turn", content: `<part is="${is.replace(/[<>"&]/g, "")}">\n${text}\n</part>` },
        ],
        tools: [],
      },
      new AbortController().signal,
    );
    if (reply.text.trim() === "") {
      throw new Refused("Haiku answered with nothing. Press again to ask once more.");
    }
    return reply.text.trim();
  }

  /** the summary of a part: the one kept, else one asked for, and kept. `is`: what the part is called */
  function make(chat: string, is: string, text: string): Promise<string> {
    if (runs.noteOf(chat).standIn === true) {
      throw new Refused("this chat is on stand-in models, and a summary is asked of a real one");
    }
    const key = `${chat} ${digest(text)}`;
    const had = kept(chat, text);
    const under = had !== null ? Promise.resolve(had) : making.get(key);
    if (under !== undefined) {
      return under;
    }
    const asked = ask(is, text)
      .then((summary) => {
        const line: Kept = { of: digest(text), at: Date.now() / 1000, summary };
        appendFileSync(fileOf(chat), `${JSON.stringify(line)}\n`);
        return summary;
      })
      .finally(() => making.delete(key));
    making.set(key, asked);
    return asked;
  }

  return { kept, make };
}
