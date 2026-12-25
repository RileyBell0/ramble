/** The turns the speaker lets go, put briefly by a small model, to stand before those it keeps. */

import { xmlEl, xmlOf } from "../lib/xml.ts";
import type { Asking } from "../shared/look.ts";
import { messagesInText } from "../shared/messages-in-text.ts";
import { summaryOf } from "../shared/summary-look.ts";
import { type SpeakerBlock, type SpeakerContext, toSpeakerMessages } from "./context.ts";
import { freshSpeaker } from "./speaker.ts";

const ITS = { part: import.meta.dir, told: "summary-speaker", what: "the speaker's summary" };

/**
 * The turns as the speaker had them, after the summary that stood before them where there is one: what arrived as it
 * was drawn for it, each reply's words and calls (`<reply>`, `<call>`), and each call's result (`<result>`).
 */
function summaryView(before: string | null, letGo: readonly SpeakerBlock[]): string {
  const context: SpeakerContext = { ...freshSpeaker(), blocks: [...letGo] };
  const drawn = messagesInText(toSpeakerMessages({ text: "", tools: [] }, context).slice(1));
  const summary = before === null ? [] : [xmlOf(xmlEl("summary", [], `\n${before}\n`))];
  return [...summary, ...drawn].join("\n");
}

/** `before`: the summary that stood before the turns let go (null: none). */
export function summariseBy(model: Asking) {
  return (before: string | null, letGo: readonly SpeakerBlock[], stop: AbortSignal): Promise<string> =>
    summaryOf(model, ITS, summaryView(before, letGo), stop);
}
