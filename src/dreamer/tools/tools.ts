/** The dreamer's tools over one area, by name. */

import type { Store } from "../../store/store.ts";
import type { Handles } from "../handles.ts";
import type { Pending } from "../pending.ts";
import { changeEntry } from "./change-entry.ts";
import { collapseEntries } from "./collapse-entries.ts";
import { createMemory } from "./create-memory.ts";
import { deleteMemory } from "./delete-memory.ts";
import { explore } from "./explore.ts";
import { fadeEntry } from "./fade-entry.ts";
import { gistEntries } from "./gist-entries.ts";
import { link } from "./link.ts";
import { mergeMemories } from "./merge-memories.ts";
import { moveEntry } from "./move-entry.ts";
import { renameMemory } from "./rename-memory.ts";
import { splitEntry } from "./split-entry.ts";
import { type Args, no, type Reply, type Tool, type Working } from "./tool.ts";
import { unlink } from "./unlink.ts";

const TOOLS: ReadonlyMap<string, Tool> = new Map([
  ["create_memory", createMemory],
  ["merge_memories", mergeMemories],
  ["rename_memory", renameMemory],
  ["delete_memory", deleteMemory],
  ["link", link],
  ["unlink", unlink],
  ["move_entry", moveEntry],
  ["change_entry", changeEntry],
  ["split_entry", splitEntry],
  ["collapse_entries", collapseEntries],
  ["fade_entry", fadeEntry],
  ["gist_entries", gistEntries],
  ["explore", explore],
]);

/** What the look's calls came to, for its record. */
export type Tally = { calls: number; explored: number; refused: string[] };

export function toolsOver(db: Store, handles: Handles, pending: Pending) {
  const tally: Tally = { calls: 0, explored: 0, refused: [] };
  const answered = (reply: Reply): string => {
    tally.calls += 1;
    if (reply.refused !== null) {
      tally.refused.push(reply.refused);
    }
    return reply.said;
  };
  return {
    tally,
    /** a call, answered */
    call(name: string, args: Args): string {
      const { why: _why, ...named } = args;
      const said = `${name} ${JSON.stringify(named)}`;
      const propose: Working["propose"] = (changes, uses = [], then) => {
        const toMake = uses.flatMap((one) => one.made?.toMake ?? []);
        const answer = pending.propose(said, [...toMake, ...changes], then ?? (() => undefined as never)); // cast: with nothing to read, nothing is
        for (const { made } of answer.yes ? uses : []) {
          if (made !== null) {
            made.toMake = null;
          }
        }
        return answer;
      };
      const tool = TOOLS.get(name);
      const reply =
        tool === undefined
          ? no("not-written", {}, `a call of "${name}", no tool of this look`)
          : tool(args, { db, handles, pending, propose });
      if (name === "explore" && reply.refused === null) {
        tally.explored += 1;
      }
      return answered(reply);
    },
    /** a call wrong in its structure */
    callFaults: (faults: string): string => answered(no("call-faults", { faults }, faults)),
  };
}
