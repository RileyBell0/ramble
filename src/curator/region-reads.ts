/** What the curator reads of the store by region. */

import type { Store } from "../store/store.ts";
import { rows } from "./reads.ts";

/** The region learned last, whose use of the memories counts. */
export function lastRecord(db: Store): string | null {
  const [row] = rows<{ id: string }>(
    db,
    "SELECT id FROM memories WHERE experience = 1 ORDER BY region_number DESC LIMIT 1",
  );
  return row?.id ?? null;
}
