/**
 * `open`: the thinker opens messages it has had word of, by id, any number at once.
 * Each one named is given whole, and so is every unopened one before it, so none is skipped. One already opened is
 * given whole again. Nothing is opened past the last it named, and a call naming none opens nothing. Only a message
 * whose word is in its context can be named.
 */

import { xmlOf } from "../lib/xml.ts";
import { renderOpened } from "../shared/context/render.ts";
import type { Config, Context, OpenedMessage } from "../shared/context/types.ts";
import { messagesInView } from "./discuss.ts";
import { prompt } from "./prompts.ts";

/** What an `open` of these ids comes to: the messages it opened, and the tool's answer (each given
 * whole: `each`, a message a part). */
export async function open(
  context: Context,
  named: readonly string[],
  whole: (ids: readonly number[]) => Promise<OpenedMessage[]>,
  now: Temporal.Instant,
  config: Config,
): Promise<{ opened: OpenedMessage[]; answer: string; each: string[] }> {
  const inView = messagesInView(context);
  const naming = named.map((id) => inView.find((one) => `C${one.id}` === id));
  if (naming.length === 0 || naming.includes(undefined)) {
    const ids = inView.map((one) => `C${one.id}`);
    const answer = prompt("open_no-message", { ids: ids.length === 0 ? "none" : ids.join(", ") });
    return { opened: [], answer, each: [] };
  }
  const waiting = inView.filter((one) => !one.opened);
  const lastNamed = Math.max(...naming.map((one) => waiting.findIndex((each) => each.id === one?.id)));
  const again = inView.filter((one) => one.opened && naming.some((each) => each?.id === one.id));
  const opening = [...waiting.slice(0, lastNamed + 1), ...again].map((one) => one.id);
  const messages = await whole(opening);
  const each = messages.map((one) => xmlOf(renderOpened(one, now, config)));
  return { opened: messages, answer: each.join("\n"), each };
}
