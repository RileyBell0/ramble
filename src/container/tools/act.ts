/**
 * The seven ordinary tools (`read`, `grep`, `glob`, `list`, `edit`, `write`, `shell`) and a note's write, as they run
 * inside a side's container (`../child.ts` calls `act` for each request): each in a file of its own here. The tools are
 * a coding agent's usual ones, run in a container, and answer as opencode's own do: each follows opencode v2.4.3's,
 * `list` opencode v1.0.0's `ls` (v2 has none); opencode is MIT. grep, glob and list run ripgrep with opencode's own
 * arguments.
 *
 * Where ours differs: a line's number is written `L8| ` where opencode writes `8: ` (a CSV row "8: 107,..." reads as
 * data); a command is killed at its timeout, not moved to the background (there is no way to tell the thinker a
 * background command ended); images and PDFs are not taken ("Cannot read binary file"); `~` is the container's home, and
 * its named places (`~/notes`, `~/collab`, `~/chat`, `~/internal_chat`) are shown so; a write or an edit under `~/notes`
 * is answered with the note read back; a pipe or a device is never opened by read, edit or write.
 *
 * What a tool answers is its result. Where the tool itself refuses (a file not there, an argument it will not take), the
 * answer is its message, `refused`: it brings no source. Anything else thrown is a failure of our code, which the child
 * reports as such. A call's arguments are checked against the tool's schema before it is sent here
 * (`shared/tools/checked.ts`), so each is the type it should be.
 */

import { type Answer, type Args, Refused } from "./call.ts";
import { edit } from "./edit.ts";
import { glob } from "./glob.ts";
import { grep } from "./grep.ts";
import { list } from "./list.ts";
import { type NoteAnswer, note } from "./note.ts";
import type { Place } from "./paths.ts";
import { read } from "./read.ts";
import { shell } from "./shell.ts";
import { write } from "./write.ts";

/** One act the child is asked: an ordinary tool's call, or a note's write. */
export type Act =
  | Readonly<{ kind: "tool"; name: string; args: Readonly<Record<string, unknown>> }>
  | Readonly<{ kind: "note"; path: string; text: string }>;

/** The ordinary tools, as the unknown-tool answer names them. */
const TOOLS = ["read", "grep", "glob", "list", "edit", "write", "shell"] as const;

/** One act run: the tool's answer, or the note's. Throws only where our own code fails. */
export async function act(request: Act, place: Place): Promise<Answer | NoteAnswer> {
  try {
    return request.kind === "note" ? note(request.path, request.text, place) : await tool(request, place);
  } catch (error) {
    if (!(error instanceof Refused)) {
      throw error;
    }
    return request.kind === "note" ? { said: error.message } : { text: error.message, refused: true };
  }
}

function tool(call: Readonly<{ name: string; args: Args }>, place: Place): Promise<Answer> | Answer {
  const { name, args } = call;
  switch (name) {
    case "read":
      return read(args, place);
    case "grep":
      return grep(args, place);
    case "glob":
      return glob(args, place);
    case "list":
      return list(args, place);
    case "edit":
      return edit(args, place);
    case "write":
      return write(args, place);
    case "shell":
      return shell(args, place);
    default:
      // (every ordinary tool named)
      throw new Refused(`Unknown tool: ${name}. Available tools: ${TOOLS.join(", ")}`);
  }
}
