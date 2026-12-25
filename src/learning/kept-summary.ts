/** A memory's summary as the store keeps it: what it was made from, whether it still stands, and keeping a new one. */

import { packVector } from "../lib/vectors.ts";
import type { Store } from "../store/store.ts";
import type { NewSummary } from "./plan.ts";

/** What a summary is kept as made from: the message its memory was shown in, by its hash. */
export const madeFrom = (message: string): string => new Bun.CryptoHasher("sha256").update(message).digest("hex");

/** Whether a memory's standing summary was made from exactly this message, and has its vectors under `embedder`. */
export function summaryStands(
  store: Store,
  { memory, message }: Readonly<{ memory: string; message: string }>,
  embedder: string | null,
): boolean {
  const standing = store
    .query<{ from: string | null; holds: string; gist: string; line: string }, [string]>(
      `SELECT summary_from AS "from", summary_holds AS holds, summary_gist AS gist, summary_line AS line FROM memories
        WHERE id = ?`,
    )
    .get(memory);
  if (standing === null || standing.from !== madeFrom(message)) {
    return false;
  }
  if (standing.holds === "" || standing.gist === "" || standing.line === "") {
    return false;
  }
  if (embedder === null) {
    return true;
  }
  const rows = store
    .query<{ n: number }, [string, string]>(
      "SELECT COUNT(DISTINCT of) AS n FROM embeddings WHERE memory_id = ? AND model = ? AND of IN ('holds', 'helps', 'whole')",
    )
    .get(memory, embedder);
  return rows?.n === 3;
}

/** A summary kept: the memory's four columns, what it was made from, and its vectors. */
export function keepSummary(store: Store, one: NewSummary): void {
  store
    .query(
      `UPDATE memories
         SET summary_holds = ?, summary_helps = ?, summary_gist = ?, summary_line = ?, summary_from = ?
       WHERE id = ?`,
    )
    .run(one.summary, one.mayHelpWith, one.gist, one.line, one.from, one.memory);
  // (its vectors are of this summary: the last one's go, whether or not there are new ones)
  store.query("DELETE FROM embeddings WHERE memory_id = ?").run(one.memory);
  if (one.vectors !== null) {
    for (const [of, vector] of [
      ["holds", one.vectors.summary],
      ["helps", one.vectors.mayHelpWith],
      ["whole", one.vectors.whole],
    ] as const) {
      store
        .query("INSERT INTO embeddings (memory_id, model, dim, vector, of) VALUES (?, ?, ?, ?, ?)")
        .run(one.memory, one.vectors.model, vector.length, packVector(vector), of);
    }
  }
}
