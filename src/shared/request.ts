/**
 * A request as either side sends it to its model, in plain data: what the driver turns into its model's own form.
 * Nothing here says which model it is.
 */

import type { ToolCall } from "./model.ts";

/** A tool as the model is told of it. */
export type ToolSpec = Readonly<{ name: string; description: string; parameters: unknown }>;

/** What a side is told on every call: read fresh each time, so an edit reaches the next call. */
export type Instructions = Readonly<{ text: string; tools: readonly ToolSpec[] }>;

/**
 * One message of a request. In the user role only what a side is asked on the plain request: the thinker's pause and
 * clean-up notes (`note`), and what opens each of the speaker's turns (`turn`, as Claude takes it); and what a
 * small model's read is shown (`view`: the cutter's, the hold read's, the speaker's summary's).
 */
export type ModelMessage = Readonly<
  | { role: "system"; kind: "instructions" | "memory" | "notice"; content: string }
  | { role: "user"; kind: "note" | "turn" | "view"; content: string }
  | {
      role: "assistant";
      content: string;
      reasoning: string | null;
      calls: readonly ToolCall[];
      native?: unknown;
    }
  | { role: "tool"; callId: string; content: string }
>;

/**
 * `require`: the one tool the reply must call, by name, where the route can say so (for a read asked once more where no
 * call came).
 */
export type Request = Readonly<{ messages: readonly ModelMessage[]; tools: readonly ToolSpec[]; require?: string }>;
