/** The speaker as the run has it: its loop (`speaker.ts`), handed what it asks for, and its state. */

import type { Messages } from "../chat/messages.ts";
import type { Container } from "../container/container.ts";
import type { Ended } from "../lib/ended.ts";
import type { Models } from "../models.ts";
import type { SpeakerContext } from "./context.ts";
import { instructions } from "./instructions.ts";
import { speaker } from "./speaker.ts";
import { summariseBy } from "./summary.ts";

export function createSpeaker(
  {
    models,
    messages,
    container,
    changed,
  }: {
    models: Models;
    messages: Messages;
    container: Container;
    /** told each time what a save keeps of it has changed */
    changed: () => void;
  },
  from: SpeakerContext,
) {
  let context = from;
  const { inbox, toThinker, forward, chat } = messages.speaker;
  return {
    async run(stop: AbortSignal): Promise<Ended> {
      const { ended } = await speaker(from, {
        models: { speak: models.speaker.reply, cleanUp: models.speaker.cleanUp },
        instructions,
        inbox,
        tools: {
          tools: () => instructions().tools,
          examples: () => models.speaker.examples(instructions().tools),
          inContainer: container.run,
          writeNote: container.write,
          notesAt: `${container.home}/notes`,
          messageOf: messages.messageOf,
          toThinker,
          forward,
          chat,
          now: () => Temporal.Now.instant(),
        },
        summarise: summariseBy(models.speaker.summary),
        saw: (after) => {
          context = after;
          inbox.kept();
          changed();
        },
        stop,
      });
      return ended;
    },
    state: (): SpeakerContext => context,
  };
}
