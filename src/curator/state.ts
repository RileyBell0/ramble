/**
 * The thinker's state, read as its context stands: what the curator asks with. The thinker's request as it stands,
 * without the memories brought to it (or what was brought would choose what is brought next), is made one text, and the
 * state reader reads it to the end; the near and far readings at that end are the state.
 *
 * A read is made only where the thinker has said something since the last: asked again with nothing new, the last
 * read is given. No reader, or nothing of the thinker's in its context: none.
 *
 * `along` reads the same text for the spans of a stretch of the thinker's own work in it: those that end after the
 * context's first so many blocks, with as many before them as a state at the first of them reaches back over. The
 * state at each is made from them where the crowd is fed (`nearAlong`), as the state at now is made here. Only the
 * thinking's blocks are ever such work: what stands before them in the request (the instructions, the sources kept at
 * the front, the recent history, the summary of what left) is never among the new spans, whatever is asked.
 */

import { type Span, STATE_LAYERS, type StateReader, type StateText, stateText } from "../driver/state-reader.ts";
import type { Context } from "../shared/context/types.ts";
import { withoutBrought } from "../shared/context/util.ts";
import type { Instructions } from "../shared/request.ts";
import { askingSpans, readAsking, type StateAsked } from "../shared/state-readings.ts";
import { requestOf } from "../thinker/ask-model.ts";

/** The spans of a stretch of the thinker's work, as read: the spans in order, the new work's from the one numbered
 * `first`; how many of the new work's spans, its first ones, end within the blocks said to be `walked` already; and
 * how many bytes of the new work the reader's window left unread (0: it read all of it). */
export type WorkSpans = Readonly<{
  model: string;
  spans: readonly Span[];
  first: number;
  walked: number;
  unread: number;
}>;

/** How many bytes a token is taken to have when the spans of a stretch are first asked for. A token is seldom so
 * short, so this asks for more than are needed; where it has still asked for too few, they are asked for again at
 * a byte a token, which no token is shorter than. */
const BYTES_A_TOKEN = 2;

export function stateReads(reader: StateReader | null, told: () => Instructions) {
  // (held in memory alone: its vectors are big, and a run carried on reads its state again from the context it saved)
  let last: { of: string; asked: Promise<StateAsked | null> } | null = null;
  /** the thinker's request as one text, without the memories brought to it */
  const textOf = (context: Context): StateText => {
    const messages = requestOf(withoutBrought(context), told()).messages;
    return stateText(messages, (at) => messages[at]?.role === "assistant");
  };
  return {
    /** the spans of what comes after the context's first `held` blocks (none or fewer: after all that stands before
     * its blocks). `walked`: a number of blocks no less, where some of that work was gone over already: how many of
     * the new spans lie in it is said. Null: there is no reader. "nothing new": nothing of the thinker's work comes
     * after the `held` blocks. */
    async along(
      context: Context,
      held: number,
      stop: AbortSignal,
      walked = held,
    ): Promise<WorkSpans | "nothing new" | null> {
      if (reader === null) {
        return null;
      }
      const made = textOf(context);
      const whole = Buffer.byteLength(made.text, "utf8");
      // (where the thinking's own work begins in the text: after all that the request has with none of its blocks, and
      // after the summary of what left, which is drawn at the head of the first block's reasoning and so only where
      // there is a block: its length is what the text loses without it)
      const front = sharedBytes(textOf({ ...context, blocks: [] }).text, made.text);
      const summary =
        context.frontSummary === null
          ? 0
          : Math.max(0, whole - Buffer.byteLength(textOf({ ...context, frontSummary: null }).text, "utf8"));
      // (where so many blocks end: as far as the text with those blocks alone and the whole text agree; never
      // before the thinking's own work begins)
      const endOf = (blocks: number): number =>
        Math.max(
          front + summary,
          blocks <= 0
            ? 0
            : sharedBytes(textOf({ ...context, blocks: context.blocks.slice(0, blocks) }).text, made.text),
        );
      const join = endOf(held);
      const fresh = whole - join;
      if (fresh <= 0) {
        return "nothing new";
      }
      const reach = askingSpans();
      const spansOf = async (asked: number) => {
        const read = await reader.read(made, stop, { spans: { context: asked } });
        const spans = read.parts.find((part) => part.name === "context")?.own?.spans ?? [];
        const first = spans.findIndex((span) => span.end > join);
        // (enough: as many before the new work as its first state reaches back over, or all the reader has)
        const enough = first >= reach || spans.length < asked;
        return { read, spans, first: first < 0 ? spans.length : first, enough };
      };
      const sure = Math.ceil(fresh / 64) + reach;
      const likely = Math.min(sure, Math.ceil(fresh / BYTES_A_TOKEN / 64) + reach);
      let got = await spansOf(likely);
      if (!got.enough && likely < sure) {
        got = await spansOf(sure);
      }
      const { read, spans, first } = got;
      // (where the reader gave no span of the new work, none of it was read)
      const none = first >= spans.length;
      const walkedTo = walked <= held ? join : endOf(walked);
      const unwalked = spans.findIndex((span) => span.end > walkedTo);
      return {
        model: `${read.model}@${STATE_LAYERS}`,
        // (no more before the new work than its first state reaches back over)
        spans: spans.slice(Math.max(0, first - reach)),
        first: Math.min(first, reach),
        walked: Math.max(0, (unwalked < 0 ? spans.length : unwalked) - first),
        unread: none ? fresh : Math.max(0, (read.leftOut?.bytes ?? 0) - join),
      };
    },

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

/** How many bytes two texts begin with in common. */
function sharedBytes(a: string, b: string): number {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  const most = Math.min(x.length, y.length);
  let same = 0;
  while (same < most && x[same] === y[same]) {
    same += 1;
  }
  return same;
}
