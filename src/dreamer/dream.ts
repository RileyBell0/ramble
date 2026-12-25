/**
 * One look of the dreamer's, over the regions that have left the thinker's recent history since its last:
 *
 *   area       one, from all of those regions; the curator makes it (`curator/area.ts`). The instructions, the area, the
 *              tools (`tools/`), until a reply with no call
 *   landing    each call it makes is a pending change (`pending.ts`), tried on the store as it is made, which says yes
 *              or no; they are written in one go as it ends
 *   summaries  of the memories changed, and of those looked over
 *   mark       how far the look went (`marks.ts`), and where one further pass might look, anywhere in the store, which
 *              its area is asked at its end
 *
 * That further pass is the follow-up (`follow-ups.ts`), looked at the same way but apart: it waits in the store, by the
 * look's mark, until it is taken, and nobody waits for it. Looks come first: it is begun while none is under way, and
 * where one begins meanwhile it lands after that one, so what both would change is the look's (`pending.ts`).
 *
 * All of it runs beside learning, so every write goes through a gate that holds it while the thinker waits at a cut. A
 * failure ends the look, which then leaves no mark: the next starts from the same regions, and makes the summaries this
 * one left owed. A stop or a refusal leaves a follow-up waiting, to be begun again.
 */

import { join } from "node:path";
import type { Area, AreaFrom } from "../curator/area.ts";
import { machineNow } from "../lib/dates.ts";
import { endedOn } from "../lib/ended.ts";
import { wording } from "../lib/wording.ts";
import { logFor } from "../log/log.ts";
import { numbersLog } from "../log/numbers.ts";
import { type Asking, look } from "../shared/look.ts";
import type { ToolSpec } from "../shared/request.ts";
import { SUMMARY_OWED } from "../store/rules.ts";
import { beginStep } from "../store/steps.ts";
import { type Store, transaction } from "../store/store.ts";
import { addedXml, areaXml } from "./area-form.ts";
import { areaMade } from "./areas.ts";
import { entriesHeld } from "./changes/places.ts";
import { type Answered, answerOf, type Embed, type Proposal, startOf } from "./follow-ups.ts";
import { Handles } from "./handles.ts";
import { lookedOver } from "./looked-over.ts";
import { type FollowUpWaiting, LOOK_MARKS, lookStart, markFollowUp, markLook } from "./marks.ts";
import { Pending } from "./pending.ts";
import { KEEPING_AREA, saidAs } from "./tools/tool.ts";
import { toolsOver } from "./tools/tools.ts";
import { LookWriter, listed, rows, type Touched } from "./writer.ts";

const log = logFor("dreamer");

const TOOLS_FILE = join(import.meta.dir, "prompts");

export type Dreamer = Readonly<{
  db: Store;
  /** the dreamer's looks */
  model: Asking;
  /** these memories' summaries made (learning's own step). -> what keeps them, at a time, in a write already open */
  summarise: (memories: readonly string[], stop: AbortSignal) => Promise<(at: number) => void>;
  /** words as a vector (null: no embedder answering) */
  embed: Embed;
  clock: () => number;
  /** the run, in each look's id */
  runId: string;
  /** told each look's id before its first call, with how many regions it starts from and the number of the last */
  named: (look: string, regions: number, through: number) => void;
  /** a write of the look's, made once the thinker is not redrawing its context at a cut */
  gate: <T>(write: () => T, stop: AbortSignal) => Promise<T>;
  /** a write of a follow-up's, made once no look is under way besides */
  gateBehind: <T>(write: () => T, stop: AbortSignal) => Promise<T>;
}>;

/** The dreamer's looks: over what has settled, and the follow-ups those propose. */
export function dreamer(o: Dreamer) {
  /** what each look touched as it landed, for one under way beside it */
  const landed: Touched[] = [];

  return {
    /** a look, over the regions numbered before `settledBefore` */
    async look(settledBefore: number, stop: AbortSignal): Promise<void> {
      const at = o.clock();
      const { after, regions, through } = lookStart(o.db, settledBefore);
      if (through === null) {
        return; // nothing settled since the last look that finished
      }
      const look = `${o.runId}:sleep:${crypto.randomUUID().slice(0, 8)}`;
      o.named(look, regions.length, through.number);
      const w = new LookWriter(o.db, () => at, look, o.runId, landed);

      // (a region that holds nothing has nothing to look over)
      const memories = regions.filter((id) => entriesHeld(o.db, id).length > 0);
      const answered =
        memories.length === 0 ? null : await areaOf(o, w, 1, { memories, near: null, proposal: null }, stop);
      const proposal =
        answered?.outcome === "proposed" ? { area: 1, prose: answered.prose, memories: answered.memories } : null;
      await summariesOwed(o, w, [...w.lookedOver], stop);
      const mark = { look, through, from: after, regions: regions.length, proposal };
      await o.gate(() => markLook(new LookWriter(o.db, () => at, LOOK_MARKS), mark), stop);
    },

    /** A follow-up, as part of the look that proposed it. One that fails lands nothing, and is not tried again. */
    followUp,
  };

  async function followUp(waiting: FollowUpWaiting, stop: AbortSignal): Promise<void> {
    const { look, at, proposal } = waiting;
    const behind = { ...o, gate: o.gateBehind };
    let notLooked: string | null = null;
    try {
      const from = await startOf(o.db, o.embed, proposal, stop);
      if (from === null) {
        notLooked = "nothing in the store to start from";
      } else {
        const w = new LookWriter(o.db, () => at, look, o.runId, landed);
        await areaOf(behind, w, 2, { ...from, proposal }, stop);
        await summariesOwed(behind, w, [...w.lookedOver], stop);
      }
    } catch (error) {
      if (stop.aborted || endedOn(error).why === "refused") {
        throw error;
      }
      notLooked = error instanceof Error ? error.message : String(error);
    }
    await behind.gate(() => markFollowUp(o.db, waiting, notLooked), stop);
  }
}

/** Where an area starts, and the proposal it is of (null: it is of the regions that settled). */
type From = AreaFrom & Readonly<{ proposal: Proposal | null }>;

/** An area made from the store as it stands now, and looked at. */
async function areaOf(
  o: Dreamer,
  w: LookWriter,
  number: number,
  from: From,
  stop: AbortSignal,
): Promise<Answered | null> {
  const area = await areaMade(o.db, { memories: from.memories, near: from.near }, stop);
  const size = { memories: area.members.length, tokens: area.tokens };
  return log.during(
    "looking over an area",
    { area: number, from: from.memories, proposal: from.proposal, ...size },
    () => lookAt(o, w, { number, from, area }, stop),
    (answered) => ({ answered }),
  );
}

/**
 * The summaries owed: of each memory a landing has changed since its summary was made (this look's, or one's that was
 * stopped before it came to them), and of each of `lookedAt`, where it reads otherwise than its summary was made
 * from.
 */
async function summariesOwed(o: Dreamer, w: LookWriter, lookedAt: readonly string[], stop: AbortSignal): Promise<void> {
  const owed = rows<{ id: string }>(
    o.db,
    `SELECT id FROM memories WHERE visible = 1 AND (summary_from = ? OR id IN ${listed(lookedAt)}) ORDER BY rowid`,
    SUMMARY_OWED,
    ...lookedAt,
  );
  const keep = await o.summarise(
    owed.map((one) => one.id),
    stop,
  );
  await o.gate(
    () =>
      transaction(o.db, () => {
        beginStep(o.db, { kind: "dreamer", who: w.look, region: null, runId: w.runId, at: machineNow() });
        keep(w.clock());
      }),
    stop,
  );
}

/** One area looked at: its calls held as they are made, and landed in one go as it ends. One that throws lands
 * nothing. -> where it would have a further pass look (null: a follow-up, which is not asked). */
async function lookAt(
  o: Dreamer,
  w: LookWriter,
  { number, from, area }: Readonly<{ number: number; from: From; area: Area }>,
  stop: AbortSignal,
): Promise<Answered | null> {
  const roots = from.memories;
  const handles = new Handles(o.db);
  const xml = areaXml(o.db, handles, area.members);
  const numbered = numbersLog("dreamer");
  numbered(handles.numbers());
  const pending = new Pending(w);
  const tools = toolsOver(o.db, handles, pending);
  const members = roots.map((id) => rootOf(o.db, id));
  /** the handles of each set of deletes cancelled, in turn */
  const askedAgain: string[][] = [];
  /** whether it has been asked where a further pass might look; its reply to that; and what the reply comes to */
  let asked = false;
  let answer: string | null = null;
  let answered: Answered | null = null;

  /** the area landed; or, where a memory it deletes has gained entries it was never shown, those deletes cancelled
   * and the entries shown, for it to go on from */
  const land = async (said: string): Promise<string | null> => {
    if (asked) {
      // (the first reply after the question, read again each time: a delete cancelled gives a memory its handle back)
      answer ??= said;
      answered = answerOf(answer.trim(), handles);
    }
    const cancelled = await o.gate(() => pending.land(record), stop);
    if (cancelled.length === 0) {
      return null;
    }
    const named = handles.back(cancelled.map((one) => one.memory));
    askedAgain.push(named);
    // (read with the area's other calls made: a memory a merge here made stands only so)
    const memories = pending.read(() => addedXml(o.db, handles, cancelled));
    return saidAs("added-since", { memories, handles: named.join(", ") });
  };

  await look(
    o.model,
    {
      instructions: wording(join(import.meta.dir, "instructions"), KEEPING_AREA),
      tools: JSON.parse(wording(TOOLS_FILE, `${KEEPING_AREA}-tools`)) as ToolSpec[], // cast: the file is a list of specs
      view: saidAs("user", { area: xml }),
      take: (call) => {
        const taken = tools.call(call.name, call.args);
        numbered(handles.numbers());
        return taken;
      },
      faults: (_call, said) => tools.callFaults(said),
      open: ["as"],
      endsOnDone: true,
      ...(from.proposal === null ? { afterClose: ask } : {}),
      atEnd: land,
    },
    stop,
  );
  return answered;

  function ask(): string {
    asked = true;
    return saidAs("next");
  }

  /** the area's record, on the newest entry of each memory it gave whole: written with the landing */
  function record(): void {
    const made = handles.madeHere();
    const did = pending.calls.flatMap((call) => call.changes.map((one) => one.name));
    const alsoWhole = area.members
      .filter((one) => one.level === "whole" && !roots.includes(one.id))
      .map((one) => rootOf(o.db, one.id));
    for (const root of [...members, ...alsoWhole]) {
      const newest = root.entries.at(-1);
      if (newest !== undefined) {
        lookedOver(w, newest, {
          memory: root.id,
          job: KEEPING_AREA,
          lines: root.entries.length,
          last_membership: root.last,
          area: number,
          area_roots: members.length,
          area_memories: area.members.length,
          area_tokens: area.tokens,
          created: made.length,
          made: made.filter((one) => one.made?.toMake === null).map((one) => one.id),
          linked: did.filter((name) => name === "putIn").length,
          unlinked: did.filter((name) => name === "takeOut").length,
          explored: tools.tally.explored,
          refused: tools.tally.refused.length,
          ...(tools.tally.refused.length === 0 ? {} : { not_written: tools.tally.refused }),
          ...(pending.notLanded.length === 0 ? {} : { not_landed: pending.notLanded }),
          ...(askedAgain.length === 0 ? {} : { asked_again: askedAgain }),
          calls: tools.tally.calls,
          handles: Object.fromEntries(handles.given),
          ...(from.proposal === null ? { proposal: answered } : { follow_up: { proposed_by: [from.proposal] } }),
        });
      }
    }
  }
}

/** A memory as its area was given it: its entries, and the newest link that put one there. */
const rootOf = (db: Store, id: string): Readonly<{ id: string; entries: readonly string[]; last: string | null }> => ({
  id,
  entries: entriesHeld(db, id),
  last:
    rows<{ last: string }>(
      db,
      "SELECT id AS last FROM links WHERE from_id = ? AND residence = 1 ORDER BY rowid DESC LIMIT 1",
      id,
    )[0]?.last ?? null,
});
