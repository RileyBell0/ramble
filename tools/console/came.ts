/** What the looks at memory brought, as the curator logs it. */

import type { Details } from "./types.ts";

/** The memories brought, and what the looks that brought them began from: a memory that was a root, and whatever a walk to
 * one of the others set out from, most often an entry. */
export function broughtFrom(came: readonly Details[]): { memories: string[]; starts: string[] } {
  const starts = came.flatMap(({ memory, how, from }) => {
    const { start } = (from ?? {}) as { start?: { id: string } }; // cast: as the curator logs it
    return how === "root" ? [String(memory)] : start === undefined ? [] : [start.id];
  });
  return { memories: [...new Set(came.map(({ memory }) => String(memory)))], starts: [...new Set(starts)] };
}
