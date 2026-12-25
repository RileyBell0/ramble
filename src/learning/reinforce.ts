/**
 * Reinforce: what the region showed worth finding again, in two reads
 * that don't know about each other, run beside Link over the view Link sees (its learnings by R handle), each under the
 * date line (when the region ended).
 *
 * - Surfacing: what's most worth keeping for later work, a `surface` call a thing with a quick why; then a blind rating
 *   of each thing named (I1, I2 ...), a `rate` call each; what is rated "definitely" is kept. The rating's look ends
 *   once every thing is rated; one that stops short is told once what it left (`surfacing-rate-unrated.md`), and one
 *   that made no call at all stops the learning.
 * - Links: bets about some other day, two or more things later work standing at one would be better off shown the rest
 *   of, a `link` call each; refused where a handle isn't listed, there is only one, it gives no how, or every thing in
 *   it is from before the region (a memory or an entry).
 * Nothing either keeps changes what a memory says; they only make some things likelier to come up.
 */

import { clockTime, longDate } from "../lib/dates.ts";
import { wording } from "../lib/wording.ts";
import { xmlText } from "../lib/xml.ts";
import { type Asking, look } from "../shared/look.ts";
import { text } from "./fields.ts";
import { drawFiled, type Filed, handleOf } from "./filed.ts";
import { INSTRUCTIONS, type RegionView, said } from "./shown.ts";
import { specsIn } from "./specs.ts";

/** The rating surfacing's things are kept at. */
const KEPT_MARK = "definitely";
/** A handle from before the region: a memory or an entry. */
const BEFORE = /^(M\d+|E\d+)$/;

/** One thing surfacing named, with its rating ("" where the rating left it out). */
type Surfaced = Readonly<{ handle: string; why: string; rated: string; ratedWhy: string }>;

/** A group of two or more things that go together, by handle, and how. */
type Group = Readonly<{ handles: readonly string[]; how: string }>;

/** What Reinforce said: what the work found worth keeping, and the groups it made. */
export type Reinforced = Readonly<{ kept: readonly Surfaced[]; groups: readonly Group[] }>;

/** One look of Reinforce's, under the date line. */
function dated(now: number, message: string): string {
  return `${said("reader-today", { day: longDate(now), time: clockTime(now) })}\n\n${message}`;
}

/** Surfacing, then the rating of what it named: each thing named with its rating ("" where none). */
async function surfacing(
  model: Asking,
  shown: string,
  handles: readonly string[],
  now: number,
  stop: AbortSignal,
): Promise<Surfaced[]> {
  const surfaced: { handle: string; why: string }[] = [];
  await look(
    model,
    {
      instructions: wording(INSTRUCTIONS, "surfacing"),
      whenCut: { fails: "Reinforce's surfacing" },
      tools: specsIn("surfacing-tools"),
      view: dated(now, said("surfacing-look", { view: shown })),
      take(call) {
        const handle = handleOf(text(call.args["handle"]));
        const why = typeof call.args["why"] === "string" ? call.args["why"].trim() : "";
        if (!handles.includes(handle) || why === "") {
          return why === "" ? said("surfacing-reply-no-why") : said("surfacing-reply-no-handle", { handle });
        }
        if (surfaced.some((one) => one.handle === handle)) {
          return said("surfacing-reply-again");
        }
        surfaced.push({ handle, why });
        return said("surfacing-reply", { handle });
      },
      faults: (_call, faults) => said("surfacing-call-faults", { faults }),
    },
    stop,
  );
  if (surfaced.length === 0) {
    return [];
  }
  const ids = surfaced.map((_, i) => `I${i + 1}`);
  // (text inside the view is escaped, so a tag in it can only be the tag)
  const listed = `<surfaced>\n${surfaced.map((x, i) => `<thing handle="I${i + 1}" of="${x.handle}">${xmlText(x.why)}</thing>`).join("\n")}\n</surfaced>`;
  const marks = new Map<string, { mark: string; why: string }>();
  // every call made, taken or refused for what it named (one wrong in its structure is no call made); told once of
  // what is left unrated
  let calls = 0;
  let told = false;
  await look(
    model,
    {
      instructions: wording(INSTRUCTIONS, "surfacing-rate"),
      whenCut: { fails: "Reinforce's rating" },
      tools: specsIn("surfacing-rate-tools"),
      view: dated(
        now,
        said("surfacing-rate-look", { view: shown.replace("</learnings>", () => `</learnings>\n${listed}`) }),
      ),
      take(call) {
        calls += 1;
        const id = handleOf(text(call.args["item"]));
        const mark = String(call.args["keep_coming_up"] ?? "").trim();
        const why = typeof call.args["why"] === "string" ? call.args["why"].trim() : "";
        if (!ids.includes(id) || mark === "") {
          return mark === ""
            ? said("surfacing-rate-reply-no-mark")
            : said("surfacing-rate-reply-no-item", { item: id });
        }
        if (marks.has(id)) {
          return said("surfacing-rate-reply-again", { item: id });
        }
        marks.set(id, { mark, why });
        return said("surfacing-rate-reply", { item: id });
      },
      faults: (_call, faults) => said("surfacing-call-faults", { faults }),
      done: () => marks.size === ids.length,
      unfinished() {
        const left = ids.filter((id) => !marks.has(id));
        if (left.length === 0 || told) {
          return null;
        }
        told = true;
        return said("surfacing-rate-unrated", { items: left.join(", ") });
      },
    },
    stop,
  );
  if (calls === 0) {
    // a rating that made no call at all, once told what was left, did not do its work: learning stops
    throw new Error("Reinforce's rating: its look made no call");
  }
  return surfaced.map(({ handle, why }, i) => {
    const mark = marks.get(`I${i + 1}`);
    return { handle, why, rated: mark?.mark ?? "", ratedWhy: mark?.why ?? "" };
  });
}

/** The links read: each link kept, two or more handles and how they go together. */
async function linking(
  model: Asking,
  shown: string,
  handles: readonly string[],
  before: ReadonlySet<string>,
  now: number,
  stop: AbortSignal,
): Promise<Group[]> {
  const links: Group[] = [];
  const refuse = (why: string): string => said("reinforce-links-refused", { why });
  await look(
    model,
    {
      instructions: wording(INSTRUCTIONS, "reinforce-links"),
      whenCut: { fails: "Reinforce's links read" },
      tools: specsIn("reinforce-links-tools"),
      view: dated(now, said("reinforce-links-look", { view: shown })),
      take(call) {
        const named = call.args["handles"];
        const listed = [...new Set((Array.isArray(named) ? named : []).map((h) => handleOf(text(h))))];
        const how = typeof call.args["how"] === "string" ? call.args["how"].trim() : "";
        const unknown = listed.filter((h) => !handles.includes(h));
        if (unknown.length > 0) {
          return refuse(said("reinforce-links-why-unknown", { handles: unknown.join(", ") }));
        }
        if (listed.length < 2) {
          return refuse(said("reinforce-links-why-one"));
        }
        if (how === "") {
          return refuse(said("reinforce-links-why-no-how"));
        }
        if (listed.every((h) => before.has(h))) {
          return refuse(said("reinforce-links-why-before"));
        }
        const key = [...listed].sort().join(" ");
        if (links.some((one) => [...one.handles].sort().join(" ") === key)) {
          return said("reinforce-links-reply-again");
        }
        links.push({ handles: listed, how });
        return said("reinforce-links-reply", { handles: listed.join(", ") });
      },
      faults: (_call, faults) => refuse(`${faults}.`),
    },
    stop,
  );
  return links;
}

/**
 * Surfacing (with its rating) and the links read, at once, over the view Link sees, each under the date line (`now`, in
 * seconds: when the region ended).
 */
export async function reinforce(
  model: Asking,
  view: RegionView,
  filed: Filed,
  now: number,
  stop: AbortSignal,
): Promise<Reinforced> {
  const shown = said("reinforce-view", { context: view.context, learnings: drawFiled(filed) });
  const inView = [...view.handles.keys()];
  const handles = [...inView, ...filed.entries.map((one) => one.handle)];
  // (the region's own memory is no memory from before)
  const before = new Set(inView.filter((handle) => BEFORE.test(handle) && handle !== view.region));
  const [surfaced, groups] = await Promise.all([
    surfacing(model, shown, handles, now, stop),
    linking(model, shown, handles, before, now, stop),
  ]);
  return { kept: surfaced.filter((one) => one.rated === KEPT_MARK), groups };
}
