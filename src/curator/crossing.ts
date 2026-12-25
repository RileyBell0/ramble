/**
 * Which way a walk may cross a link. Which links a walk may follow at all is each link's own word (`walkable`, and only
 * links in force: `reads.ts`); this says only the direction.
 *
 * `learned in` and `cites` are crossed only the way they point. `learned in`: from an entry to the region it was
 * learned in, never from a region out to all it learned (a region's memory is still reached through the entries it
 * holds). `cites`: from an entry to what it came from, never from a source out to all that cite it, since a much-used
 * file would then join everything to everything. Every other kind is crossed either way.
 */
// (the kinds by their names, as `store/links.ts` writes them: this file imports nothing, so code with no `bun:sqlite`,
// a browser page say, can import it)
const ONE_WAY: ReadonlySet<string> = new Set(["learned in", "cites"]);

/** Whether a walk standing at one end of a link may cross it: `points` is which way the link runs from that end. */
export function mayCross(link: Readonly<{ kind: string; points: "out" | "in" | "" }>): boolean {
  return !(ONE_WAY.has(link.kind) && link.points === "in");
}
