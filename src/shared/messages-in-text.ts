/** Messages as one text, for a model that is shown them and does not carry them on: what was said to it as it was, each
 * reply's words and calls (`<reply>`, `<call>`), and each call's result (`<result>`). */

import { xmlEl, xmlOf } from "../lib/xml.ts";
import type { ModelMessage } from "./request.ts";

export function messagesInText(messages: readonly ModelMessage[]): string[] {
  return messages.flatMap((message): string[] => {
    if (message.role === "assistant") {
      return [
        ...(message.content === "" ? [] : [xmlOf(xmlEl("reply", [], message.content))]),
        ...message.calls.map((call) =>
          xmlOf(
            xmlEl("call", [
              ["tool", call.name],
              ["arguments", JSON.stringify(call.args)],
            ]),
          ),
        ),
      ];
    }
    return message.role === "tool" ? [xmlOf(xmlEl("result", [], `\n${message.content}\n`))] : [message.content];
  });
}
