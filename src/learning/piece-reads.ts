/**
 * A region's state reads: each piece of the thinking
 * is read by the state reader as the cutter divides it off, for the smells learning writes with its region.
 *
 * What is read is the thinker's request as it stood at the piece's end, without the memories brought to it (as the
 * curator reads its state), as one text, the piece's own part of it marked. A piece learned already is not read, and its read is let go. No reader: none.
 *
 * A read the reader failed stops the run: `failed` is told at once, and a region holding it is not learned (`of`
 * rejects).
 *
 * The reads are held in memory alone, never saved (their vectors are big, and the save is written often): a run
 * carried on reads each piece not yet learned again, from the thinking it saved.
 */

import { type StateReader, type StateText, stateText } from "../driver/state-reader.ts";
import { withoutBrought } from "../shared/context/util.ts";
import type { Instructions } from "../shared/request.ts";
import { closeText, readClose, SMELLS } from "../shared/state-readings.ts";
import { requestOf } from "../thinker/ask-model.ts";
import type { Region, Thinking } from "../thinker/room.ts";
import { joined, type PieceRead } from "./readings.ts";

/** Told where a read could not run. */
type Failed = (error: Error) => void;

/** The blocks a region is made of. */
type Blocks = Pick<Region, "from" | "to">;

/** What came of asking for a piece's read; null: nothing of the thinker's is in the piece, so none was asked for. */
type Asked = PieceRead | Readonly<{ block: number; failed: string }> | null;

export function regionReads(reader: StateReader | null, told: () => Instructions) {
  const reads = new Map<number, Promise<Asked>>();
  // each piece's own text as its read will give it back, known from when the read is sent
  const texts = new Map<number, string>();
  const send = (block: number, made: StateText, reading: StateReader, stop: AbortSignal, failed: Failed): void => {
    const one = readClose(reading, made, stop).then(
      (read): Asked => ({ block, ...read }),
      (error: unknown): Asked => {
        const cause = (error instanceof Error ? error.message : String(error)).replace(/^Error: /, "");
        if (!stop.aborted) {
          failed(new Error(`the state read of the piece ending at block ${block} could not run (${cause})`));
        }
        return { block, failed: cause };
      },
    );
    reads.set(block, one);
    texts.set(block, closeText(made));
  };
  const within = (region: Blocks): number[] =>
    [...reads.keys()].filter((block) => block > region.from && block <= region.to).toSorted((a, b) => a - b);

  return {
    /** the thinking after a change: each piece divided off, not learned and not yet read, is read */
    saw(thinking: Thinking, learnedTo: number, stop: AbortSignal, failed: Failed): void {
      if (reader === null) {
        return;
      }
      for (const block of [...reads.keys()].filter((one) => one <= learnedTo)) {
        reads.delete(block);
        texts.delete(block);
      }
      const { context, left, divisions } = thinking;
      const lived = withoutBrought(context);
      let begins = left;
      for (const ends of divisions.filter((division) => division > left)) {
        if (ends > learnedTo && !reads.has(ends)) {
          // the request as it stood at the piece's end; what is the piece's own is every reply of the thinker's the
          // request holds past where the piece begins
          const upTo = (blocks: number) => requestOf({ ...lived, blocks: lived.blocks.slice(0, blocks) }, told());
          const messages = upTo(ends - left).messages;
          const before = upTo(begins - left).messages.length;
          const made = stateText(messages, (at) => at >= before && messages[at]?.role === "assistant", {
            lead: SMELLS.storedFar.on,
          });
          if (made.prose.length === 0 && made.calls.length === 0) {
            reads.set(ends, Promise.resolve(null));
          } else {
            send(ends, made, reader, stop, failed);
          }
        }
        begins = ends;
      }
    },
    /** a region's reads, once they are back; rejects where one could not run */
    async of(region: Blocks): Promise<PieceRead[]> {
      const got = await Promise.all(within(region).flatMap((block) => reads.get(block) ?? []));
      return got.flatMap((one) => {
        if (one !== null && "failed" in one) {
          throw new Error(`the state read of the piece ending at block ${one.block} could not run`);
        }
        return one ?? [];
      });
    },
    /** a region's working as its reads will give it, known as each read is sent and so not waited for; null: none of
     * its pieces was read */
    working(region: Blocks): string | null {
      const read = within(region).flatMap((block) => texts.get(block) ?? []);
      return read.length === 0 ? null : joined(read);
    },
  };
}
