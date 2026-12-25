/**
 * The Link step: how each entry the region filed stands to what memory already held, asked of one model, a call for
 * each thing said. It gives back what the model said; what that makes in the store is `resolve.ts`'s to say.
 *
 * A handle that is not in view is said back to the model. A word for how they stand that is none of the tool's is
 * taken as `other`. The look ends on `done`.
 */

import { wording } from "../lib/wording.ts";
import { type Asking, look } from "../shared/look.ts";
import { text } from "./fields.ts";
import { drawFiled, type Filed, handleOf } from "./filed.ts";
import { INSTRUCTIONS, type RegionView, said } from "./shown.ts";
import { specsIn } from "./specs.ts";

/** A reply that ends on the word done, bare or after other words. */
const ENDS_ON_DONE = /(?:^|[^A-Za-z0-9_])[`"'*]*done[`"'*]*[.!]*[`"'*]*\s*$/i;

/** Link's words for how an entry stands to another thing, as its tool lists them. */
const LINK_AS = [
  "append",
  "echo",
  "changed",
  "changed_by",
  "settles",
  "continues",
  "differs",
  "exception",
  "other",
] as const;

/** One thing Link said of an entry. */
export type Linked = Readonly<{
  /** the entry, by its handle (R1) */
  entry: string;
  as: (typeof LINK_AS)[number];
  /** what it stands to, by its handle: a memory, an entry memory held, or another of the region's own */
  to: string;
  /** for `exception`: whether the entry is the general one, and not what it stands to */
  entryIsGeneral: boolean;
}>;

export async function link(model: Asking, view: RegionView, filed: Filed, stop: AbortSignal): Promise<Linked[]> {
  if (filed.entries.length === 0) {
    return [];
  }
  const entries = new Set(filed.entries.map((one) => one.handle));
  const isLinkable = (handle: string): boolean =>
    entries.has(handle) || (/^[ME]\d+$/.test(handle) && view.handles.has(handle));

  const linked: Linked[] = [];
  // whether a call was taken, and whether the look was told it made none
  let taken = false;
  let toldNoCall = false;
  await look(
    model,
    {
      instructions: wording(INSTRUCTIONS, "link"),
      whenCut: { fails: "Link" },
      tools: specsIn("link-tools"),
      view: said("link-user", { context: view.context, learnings: drawFiled(filed) }),
      open: ["as", "to[]"],
      take({ args }) {
        const entry = handleOf(text(args["learning"]));
        if (!entries.has(entry)) {
          return said("link-unknown-learning", { learning: JSON.stringify(text(args["learning"])) });
        }
        const written = text(args["as"]).trim().toLowerCase();
        const as = LINK_AS.find((one) => one === written) ?? "other";
        const to = (args["to"] as string[]).map(handleOf).filter((one) => one !== ""); // cast: as its tool has it
        if (to.length === 0) {
          if (as !== "other") {
            return said("link-names-nothing");
          }
          taken = true;
          const how = text(args["how"]).trim();
          return said(how === "" ? "link-noted-no-link" : "link-noted-no-side", { learning: entry });
        }
        const bad = to.filter((handle) => !isLinkable(handle) || handle === entry);
        if (bad.length > 0) {
          return said(bad.length === 1 ? "link-not-in-view" : "link-not-in-view-several", {
            handles: bad.map((one) => JSON.stringify(one)).join(", "),
          });
        }
        const entryIsGeneral = as === "exception" && args["general"] === "the learning";
        linked.push(...to.map((handle) => ({ entry, as, to: handle, entryIsGeneral })));
        taken = true;
        return said("link-noted", { learning: entry, to: to.join(", ") });
      },
      faults: (_call, faults) => said("link-call-faults", { faults }),
      endsOnDone: true,
      // (ending on `done` with no call taken, it is told its two options, once)
      afterClose(closing) {
        if (!ENDS_ON_DONE.test(closing) || taken || toldNoCall) {
          return null;
        }
        toldNoCall = true;
        return said("link-done-no-call");
      },
    },
    stop,
  );
  return linked;
}
