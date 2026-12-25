/**
 * The follow-up: how a look reaches a part of the store that recent work did not touch. Its area is asked at its end
 * where one further pass might look (`prompts/keeping-area-next.md`), and answers with memories of its own to start
 * from, words to look near, or both. That is looked at as the first was, and not asked again.
 */

import { type AreaFrom, standingAmong } from "../curator/area.ts";
import { DONE } from "../shared/look.ts";
import type { Store } from "../store/store.ts";
import type { Handles } from "./handles.ts";

/** Where an area would have a further pass look, by the store's ids, with the area's number. */
export type Proposal = Readonly<{ area: number; prose: string | null; memories: readonly string[] }>;

/** What an area answered, as its record keeps it. */
export type Answered =
  | Readonly<{ outcome: "proposed"; handles: readonly string[]; memories: readonly string[]; prose: string | null }>
  | Readonly<{ outcome: "done" }>
  | Readonly<{ outcome: "unread"; why: string; reply: string }>;

export type Embed = (
  text: string,
  stop: AbortSignal,
) => Promise<Readonly<{ model: string; vector: Float32Array }> | null>;

/** Where a proposal's area starts (null: the store holds nothing to start from). */
export async function startOf(
  db: Store,
  embed: Embed,
  proposal: Proposal,
  stop: AbortSignal,
): Promise<AreaFrom | null> {
  const memories = standingAmong(db, proposal.memories);
  const near = proposal.prose === null ? null : await embed(proposal.prose, stop);
  return memories.length === 0 && near === null ? null : { memories, near };
}

/**
 * An area's answer: `done`, or the one JSON object in the reply (whatever stands around it), its handles turned into
 * the store's ids while they still name something. Anything else is no proposal, kept with why; nothing is asked again.
 */
export function answerOf(text: string, handles: Handles): Answered {
  if (DONE.test(text)) {
    return { outcome: "done" };
  }
  const unread = (why: string): Answered => ({ outcome: "unread", why, reply: text });
  const [from, to] = [text.indexOf("{"), text.lastIndexOf("}")];
  if (from < 0 || to < from) {
    return unread("no JSON object in the reply");
  }
  let parsed: { handles?: unknown; towards?: unknown };
  try {
    parsed = JSON.parse(text.slice(from, to + 1)) as typeof parsed; // cast: between braces, so an object; its fields are checked below
  } catch {
    return unread("the reply's JSON could not be read");
  }
  const [listed, towards] = [parsed.handles ?? [], parsed.towards ?? ""];
  if (!Array.isArray(listed) || !listed.every((one) => typeof one === "string") || typeof towards !== "string") {
    return unread("handles is not a list of handles, or towards is not text");
  }
  const named = listed.map((one: string) => one.trim()).filter((one) => one !== "");
  const memories = new Set<string>();
  for (const handle of named) {
    const id = handles.memoryId(handle);
    if (id === null) {
      return unread(`${handle} names no memory in the part`);
    }
    memories.add(id);
  }
  const prose = towards.trim();
  if (memories.size === 0 && prose === "") {
    return unread("neither handles nor towards given");
  }
  return { outcome: "proposed", handles: named, memories: [...memories], prose: prose === "" ? null : prose };
}
