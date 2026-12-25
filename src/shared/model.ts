/** What a model gives back, the same for every loop: its reasoning, its text, and the tool calls it made. */

/**
 * A tool call. `unreadable`: what was wrong where the driver could not read the call the model wrote (its arguments not
 * JSON, no tool name), said in a few words; such a call is answered so and never run (`shared/tools/checked.ts`).
 */
export type ToolCall = Readonly<{
  id: string;
  name: string;
  args: Readonly<Record<string, unknown>>;
  unreadable?: string;
  /** Its arguments as the model wrote them, where they could not be read or it named no tool: sent back so. */
  raw?: string;
}>;

/**
 * A reply. `examples`: for each tool it was offered, a call to it written as this model writes one, from the driver,
 * for the answer to a call that could not be read or named no tool.
 */
export type Reply = Readonly<{
  reasoning: string;
  text: string;
  calls: readonly ToolCall[];
  examples?: Readonly<Record<string, string>>;
  /** `length`: the reply was cut for length (its reasoning, its text or its calls not finished), where the route says. */
  stopped?: "length";
  /**
   * The reply in its provider's own form, where the route sends it back so (Claude's blocks, thinking included, which
   * go back unchanged or not at all); opaque to everything but the driver.
   */
  native?: unknown;
}>;
