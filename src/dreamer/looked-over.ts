import { forgottenSql } from "../store/rules.ts";
import { ADDED, LOGGED, type LookWriter } from "./writer.ts";

/**
 * A look at a memory given whole, said on its newest entry; and counted, once a look, on each entry forgotten there that
 * nothing was done to since the look began (a follow-up is part of its look, and may come after a later one): at none left, the dreamer sees it no more.
 */
export function lookedOver(
  w: LookWriter,
  newest: string,
  note: Readonly<{ memory: string } & Record<string, unknown>>,
): void {
  const [{ memory }, at] = [note, w.clock()];
  w.db
    .query(
      `UPDATE links SET forgetting = forgetting - 1 WHERE from_id = ?1 AND residence = 1 AND ${forgottenSql("links")}
        AND COALESCE((SELECT looked_at FROM memories WHERE id = ?1), 0) < ?2
        AND NOT EXISTS (SELECT 1 FROM events touched WHERE touched.link_id = links.id AND touched.at >= ?2)`,
    )
    .run(memory, at);
  w.db.query("UPDATE memories SET looked_at = max(COALESCE(looked_at, 0), ?) WHERE id = ?").run(at, memory);
  w.lookedOver.add(memory);
  w.event(LOGGED.lookedOver, ADDED, { entry: newest }, note);
}
