/** `glob`: the files a pattern names, as opencode v2.4.3's. */

import { join } from "node:path";
import { type Answer, type Args, given, numberOr, Refused } from "./call.ts";
import { Paths, type Place, statOf } from "./paths.ts";
import {
  globRefused,
  normalized,
  ripgrep,
  SEARCH_LIMIT,
  SEARCH_TIMEOUT_MS,
  searchTimedOut,
  truncatedNote,
} from "./ripgrep.ts";

export async function glob(args: Args, place: Place): Promise<Answer> {
  const pattern = String(args["pattern"]);
  // (a path written as "undefined" or "null" is none, as opencode's)
  const path = args["path"] === "undefined" || args["path"] === "null" ? undefined : args["path"];
  const paths = new Paths(place);
  const target = paths.of(path);
  const asked = given(path) ? String(path) : ".";
  const found = statOf(target);
  if (found === undefined) {
    throw new Refused(`Search path does not exist: ${asked}`);
  }
  if (!found.isDirectory()) {
    throw new Refused(`Search path is not a directory: ${asked}`);
  }
  const limit = numberOr(args["limit"], SEARCH_LIMIT);
  const hidden = args["hidden"] === true;
  const ran = await ripgrep(
    [
      "--no-config",
      "--files",
      ...(hidden ? ["--hidden"] : []),
      `--glob=${pattern}`,
      // (a pattern given overrides rg's hidden-file filter: hidden ones left out again before the limit)
      ...(hidden ? [] : ["--glob=!**/.*"]),
      "--glob=!**/.git/**",
      ".",
    ],
    target,
    limit + 1,
    normalized,
    SEARCH_TIMEOUT_MS,
  );
  if (ran === "timed out") {
    throw new Refused(searchTimedOut);
  }
  if (ran.rows.length <= limit) {
    const refused = globRefused(ran);
    if (refused !== undefined) {
      throw new Refused(`Invalid glob in pattern ${refused}`);
    }
    if (ran.code !== 0 && ran.code !== 1 && ran.code !== 2) {
      throw new Refused(`Unable to find files matching ${pattern}`);
    }
  }
  const entries = ran.code === 1 ? [] : ran.rows.slice(0, limit);
  const out = entries.length === 0 ? ["No files found"] : entries.map((one) => paths.found(join(target, one)));
  if (ran.rows.length > limit) {
    out.push("", truncatedNote(entries.length));
  }
  return { text: out.join("\n") };
}
