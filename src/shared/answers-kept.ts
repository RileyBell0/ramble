/**
 * Models that remember what they answered: each reply is kept in a file named by the request it answers,
 * and the same request asked again is answered from the file. So a step of several requests that a pause stopped
 * part-way, begun again, asks nothing it already has: it makes the same requests, and each one comes straight back.
 * Nothing that asks knows of it.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { plain, unplain } from "../lib/kept.ts";
import type { Asking } from "./look.ts";

/** Answers kept in `folder`. */
export function answersKept(folder: string) {
  /** the requests out */
  const out = new Set<Promise<unknown>>();
  return {
    /** the model, answering from the folder what it has answered before */
    kept(model: Asking): Asking {
      const remembers = remembering(folder, model);
      return (request, stop) => {
        const reply = remembers(request, stop);
        const over: Promise<unknown> = reply.then(
          () => out.delete(over),
          () => out.delete(over),
        );
        out.add(over);
        return reply;
      };
    },
    /** resolves once every request out has been answered and its answer kept, after a stop (of steps side by side, the
     * first to stop ends what they are part of, with the others' requests still out) */
    async settle(): Promise<void> {
      await Promise.all(out);
    },
  };
}

function remembering(folder: string, model: Asking): Asking {
  return async (request, stop) => {
    const named = new Bun.CryptoHasher("sha256").update(JSON.stringify(plain(request))).digest("hex");
    const file = join(folder, `${named}.json`);
    if (existsSync(file)) {
      return unplain(JSON.parse(readFileSync(file, "utf8"))) as Awaited<ReturnType<Asking>>; // cast: as written below
    }
    const reply = await model(request, stop);
    // (a reply cut for length is not kept: asked again, it may finish)
    if (reply.stopped === undefined) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(file, JSON.stringify(plain(reply)));
    }
    return reply;
  };
}
