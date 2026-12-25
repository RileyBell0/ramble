/**
 * `dismiss`: the thinker marks a source it holds as done with. Only what is in its
 * context can be named: a source kept at the front, or a result that brought one. It is named by its number ("S5"), or
 * a file by its path. Marked, it stays where it is until the next cut, and leaves then instead of being kept.
 */

import type { Context, Source } from "../shared/context/types.ts";
import { prompt } from "../shared/tools/prompts.ts";

/** What a dismiss of `named` comes to: the source to mark (none where it names nothing held) and the tool's answer. */
export function dismiss(context: Context, named: string): { dismissed: number[]; answer: string } {
  const held = sourcesHeld(context);
  const source = held.find((one) => `S${one.id}` === named) ?? fileAt(held, named);
  if (source === undefined) {
    const ids = held.filter((one) => !one.dismissed).map((one) => `S${one.id}`);
    return { dismissed: [], answer: prompt("dismiss_no-source", { ids: ids.length === 0 ? "none" : ids.join(", ") }) };
  }
  return { dismissed: [source.id], answer: prompt("dismiss_dismissed", { id: `S${source.id}` }) };
}

/** The sources in the context: those kept at the front, then each a result brought, in order. */
function sourcesHeld(context: Context): Source[] {
  return [
    ...context.sources,
    ...context.blocks.flatMap((block) => (block.kind === "result" && block.is !== null ? [block] : [])),
  ];
}

/** The file held whose path this is (`./` before it or not); else, where one file alone has a path ending with it at
 * a folder's edge, that one: never the first of several. */
function fileAt(held: readonly Source[], named: string): Source | undefined {
  const bare = named.replace(/^\.\//, "");
  const files = held.filter((one) => one.is === "file" && one.attrs["path"] !== undefined);
  const pathOf = (one: Source): string => (one.attrs["path"] ?? "").replace(/^\.\//, "");
  const exact = files.find((one) => pathOf(one) === bare);
  if (exact !== undefined || bare === "") {
    return exact;
  }
  const ending = files.filter((one) => pathOf(one).endsWith(`/${bare}`));
  return ending.length === 1 ? ending[0] : undefined;
}
