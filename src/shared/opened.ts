import { instantOf } from "../lib/dates.ts";
import { xmlOf } from "../lib/xml.ts";
import { renderNotifications, renderOpened } from "./context/render.ts";
import type { Config, OpenedMessage } from "./context/types.ts";
import { type Message, textOf } from "./messages.ts";

/** A message as it is given whole, under the number it is shown by ("C7" is 7). */
export function openedOf(message: Message): OpenedMessage {
  const said = message.kind === "message" ? message : null;
  return {
    id: Number(message.cid.slice(1)),
    in: message.in,
    from: message.from,
    sent: instantOf(message.at),
    text: textOf(message),
    to: said?.toCid === undefined ? null : Number(said.toCid.slice(1)),
    recall: said?.recall ?? null,
  };
}

/**
 * A message as it stands in a chat, drawn as every message is: whole, as one opened is, without when it was opened;
 * a thumbs up as word of one is. `pointing`: whether what it points at is said (false: left off).
 */
export function messageDrawn(message: Message, config: Config, pointing = true): string {
  const whole = openedOf(message);
  if (message.kind === "acknowledged") {
    const on = message.toCid === undefined ? whole.id : Number(message.toCid.slice(1));
    const word = { ...whole, acknowledges: on, start: "", partial: false, opened: true };
    return xmlOf(renderNotifications([word], config).children);
  }
  const drawn = renderOpened({ ...whole, to: pointing ? whole.to : null }, whole.sent, config);
  return xmlOf({ ...drawn, attrs: drawn.attrs.filter(([name]) => name !== "opened") });
}
