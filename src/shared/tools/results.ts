/**
 * What a call to a side's ordinary tools (its container's) is as a source, where the container brought no file: the
 * call itself, by its tool and its arguments (a search, a listing, a command, a write, an edit).
 */

import type { ToolCall } from "../model.ts";
import type { Source } from "../tool-run.ts";

/**
 * The arguments that carry content rather than say what a call is: left out of its source, its record and every tie
 * to it, so a write or an edit is known by the file it named, a note by its path and a word to the speaker by what it
 * was about (a note is kept as its file, `note.ts`, and is never a call's source).
 */
const CARRIES: Readonly<Record<string, readonly string[]>> = {
  edit: ["oldString", "newString"],
  write: ["content"],
  note: ["text"],
  discuss: ["text"],
};

/**
 * A call's arguments as it typed them, less those that carry content and its `cue` (the thinker's word to its memory,
 * sent along with a call and no part of what the call is).
 */
export function keptArguments(call: ToolCall): Record<string, unknown> {
  const carried = [...(CARRIES[call.name] ?? []), "cue"];
  return Object.fromEntries(Object.entries(call.args).filter(([name]) => !carried.includes(name)));
}

/** A call's result as a source: its tool, and its arguments as kept. */
export function resultSource(call: ToolCall): Source {
  return { kind: "result", tool: call.name, arguments: keptArguments(call) };
}

/** The arguments of the call that brought a source the thinker holds, read back from its attributes. */
export function argumentsOf({ attrs }: Readonly<{ attrs: Readonly<Record<string, string>> }>): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(attrs["arguments"] ?? "{}");
    return typeof parsed === "object" && parsed !== null ? { ...parsed } : {};
  } catch {
    return {};
  }
}

/** Whether a source is what `open` gave or what a `discuss` sent: the thinker holds it as any result, but it is no
 * source to learn of, since each message in it is one already. */
export function holdsMessages(source: Readonly<{ is: string | null; attrs: Record<string, string> }>): boolean {
  return source.is === "result" && (source.attrs["tool"] === "open" || source.attrs["sent"] !== undefined);
}

/*
 * A recall is met as a source: it gets a memory, a first reading and a summary as a call's result does, so what is
 * learned can cite it. It is not a source the thinker holds, so it does not join `<sources>` at a cut: it leaves the
 * thinker's context with the block it is in.
 */

/** The parts of a recall that say what it asked for. */
const RECALL_ASKS: readonly string[] = ["what", "id"];

/**
 * A `recall` that asked for something, as a source: by what it asked (`what`, `id`; `depth` says how,
 * not what, so two recalls asked in the same words are one source, as two identical commands are). null for any other
 * call, and for a recall that asked nothing.
 */
export function recallAsked(call: ToolCall): Source | null {
  if (call.name !== "recall") {
    return null;
  }
  const asked = Object.fromEntries(
    RECALL_ASKS.flatMap((name) => {
      const value = call.args[name];
      return typeof value === "string" && value.trim() !== "" ? [[name, value] as const] : [];
    }),
  );
  return Object.keys(asked).length === 0 ? null : { kind: "result", tool: "recall", arguments: asked };
}
