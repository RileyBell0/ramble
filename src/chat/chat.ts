/**
 * The chat with the person: one file per chat, `chat.jsonl`, its whole record. The console appends what a person types;
 * the run appends what the speaker sends; the run watches the file for the person's new lines and passes each to the
 * speaker. In a chat begun with no speaker the thinker stands where the speaker does: the person's lines are passed to
 * it, and what it says is appended. What is written there is written by `messages.ts`.
 *
 * One line a chat item, a JSON object, the item as `Message` has it (`shared/messages.ts`) less `in` (always
 * the chat here), whoever wrote it:
 * - a message: `{"id": "...", "from": "Sam", "at": 1767600000.27, "kind": "message", "text": "...", "to": "..."}`
 * - a thumbs up: `{"id": "...", "from": "speaker", "at": 1767600008.5, "kind": "acknowledged", "to": "..."}`
 * - in a chat begun with no speaker, what the thinker wrote as it stopped, its own kind (`rested`, as the speaker is
 *   told of it in a chat with one), apart from what it says with `discuss`:
 *   `{"id": "...", "cid": "", "from": "thinker", "at": 1767600013.1, "kind": "rested", "text": "..."}` (its `cid` empty: it
 *   is shown with no id)
 * The run's own lines also carry `cid` and `toCid`, the ids the views show (`shared/messages.ts`); a person's line has
 * none, and is given its `cid` as the run first reads it; but in a chat harnesses share, every line comes with its
 * `cid`, the same for each of them. A line may also be another harness's, where the chat is shared with one: it is as a
 * person's, from the name that harness goes by there, and may be a thumbs up. `id` the item's own, made by whoever
 * wrote it and never given again (the run's are UUIDs); `from` a person's name, or "speaker" for the run's own
 * ("thinker" in a chat begun with no speaker); `at` when it was sent, in seconds since 1970; `text` exactly as typed or
 * sent; `to`, where there is one, the `id` of the item it replies to or gives a thumbs up to, with that one's `cid` as
 * `toCid`. Lines end in "\n"; a line is read only once its end is there.
 */
import { type Message, runsOwn, type Unnumbered } from "../shared/messages.ts";

/** How often the file is looked at for new lines. */
const EVERY_MS = 200;

/** The byte that ends a line. */
const NEWLINE = 0x0a;

/** A chat item as its line has it: a `Message` less `in`, kind by kind; a person's has no `cid` yet. */
type Line<M = Message> = M extends Message ? Omit<M, "in" | "cid"> & { cid?: string } : never;

/** What this harness said, as its line in another's file: under its name there. (What it points at may have another
 * number there, where it was said before the chat was shared: it is found there by its id.) */
export const theirLine = ({ in: _, ...line }: Message, from: string): string =>
  `${JSON.stringify({ ...line, from, toCid: undefined })}\n`;

/** A message as its line in the file. */
export const lineOf = ({ in: _, ...line }: Message): string => `${JSON.stringify(line)}\n`;

/**
 * The file watched from `from` (its first line, or where the last stop left it) until the stop. Each line is given to
 * `read` as it comes, with where the file has been read to: a person's as the message it is, the run's own as null.
 * The run's own have both a `cid` and a side's name, so a person named "speaker" is heard, and so is what comes
 * numbered from another harness.
 */
export async function watchChat(
  path: string,
  from: number,
  stop: AbortSignal,
  read: (line: (Unnumbered & { cid?: string }) | null, at: number) => void,
): Promise<{ failed?: unknown }> {
  const decoder = new TextDecoder();
  let at = from;
  while (!stop.aborted) {
    const base = at;
    const bytes = await Bun.file(path).slice(base).bytes();
    let start = 0;
    for (let end = bytes.indexOf(NEWLINE); end >= 0; end = bytes.indexOf(NEWLINE, start)) {
      let line: Line;
      try {
        line = JSON.parse(decoder.decode(bytes.subarray(start, end))) as Line; // cast: a line of the chat file as its writers write it
      } catch (error) {
        // (a line that is not one: the run ends, carried on from this line, once it is put right)
        return { failed: error };
      }
      start = end + 1;
      at = base + start;
      read(line.cid !== undefined && runsOwn(line) ? null : { ...line, in: "chat" }, at);
    }
    await Bun.sleep(EVERY_MS);
  }
  return {};
}
