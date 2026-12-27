/**
 * The thinker's state, read as its context stands: what the curator asks with. The thinker's request as it stands,
 * without the memories brought to it (or what was brought would choose what is brought next), is made one text, and the
 * state reader reads it to the end; the near and far readings at that end are the state.
 *
 * A read is made only where the thinker has said something since the last: asked again with nothing new, the last
 * read is given. No reader, or nothing of the thinker's in its context: none.
 */

import { type StateReader, stateText } from "../driver/state-reader.ts";
import type { Context } from "../shared/context/types.ts";
import { withoutBrought } from "../shared/context/util.ts";
import type { Instructions } from "../shared/request.ts";
import { readAsking, type StateAsked } from "../shared/state-readings.ts";
import { requestOf } from "../thinker/ask-model.ts";

export function stateReads(reader: StateReader | null, told: () => Instructions) {
  // (held in memory alone: its vectors are big, and a run carried on reads its state again from the context it saved)
  let last: { of: string; asked: Promise<StateAsked | null> } | null = null;
  return {
    /** the state as the context stands */
    now(context: Context, stop: AbortSignal): Promise<StateAsked | null> {
      if (reader === null) {
        return Promise.resolve(null);
      }
      const messages = requestOf(withoutBrought(context), told()).messages;
      const mine = messages.flatMap((message, at) => (message.role === "assistant" ? [at] : []));
      const made = stateText(messages, (at) => mine.includes(at));
      if (made.prose.length === 0) {
        return Promise.resolve(null);
      }
      // (what the thinker has said so far says whether anything is new: its replies only ever grow at their end)
      const of = `${mine.length} ${Bun.hash(JSON.stringify(mine.map((at) => messages[at]))).toString(36)}`;
      if (last?.of === of) {
        return last.asked;
      }
      const asked = readAsking(reader, made, stop);
      last = { of, asked };
      asked.catch(() => {
        // (a read that failed is not kept: the next asking makes it again)
        if (last?.asked === asked) {
          last = null;
        }
      });
      return asked;
    },
  };
}
