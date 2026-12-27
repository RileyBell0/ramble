/** The thinker's own thinking as the harness has it cut up: which of it is learned, what a cut would keep, and what is
 * not divided yet. Shown with the thinker's newest call, since the harness saves only how it stands now. */

import type { Divided } from "../types.ts";
import { cap, count } from "./bits.tsx";
import { go, useOf } from "./data.ts";

const LOOKS: Record<Divided["regions"][number]["state"] | "not divided yet", string> = {
  learned: "var(--ok)",
  "being learned": "var(--accent)",
  waiting: "var(--warn)",
  "not divided yet": "var(--soft)",
};
/** (about how many tokens some characters are) */
const tokens = (size: number): string => count(Math.round(size / 4));

export function CutUp({ call }: { call: number }) {
  const { data } = useOf<Divided | null>("divided");
  if (data == null || data.call !== call || (data.regions.length === 0 && data.open.size === 0)) {
    return null;
  }
  const { regions, open, could, needed, since, every } = data;
  const states = [
    ...new Set([...regions.map((one) => one.state), ...(open.size > 0 ? ["not divided yet" as const] : [])]),
  ];
  const kept = regions.filter((one) => one.kept);
  const size = (some: { size: number }[]): number => some.reduce((sum, one) => sum + one.size, 0);
  const leaving = size(regions) - size(kept);
  const line =
    "grid w-full grid-cols-[84px_56px_190px_minmax(0,1fr)] items-baseline gap-x-3 rounded px-1 py-0.5 text-left";
  return (
    <section className="space-y-1.5">
      <h3 className="font-semibold">Its thinking, cut into regions</h3>
      <div>
        <div className="flex h-4 gap-0.5">
          {regions.map((one) => (
            <span
              key={one.region}
              className="min-w-0.5 rounded-xs"
              title={`Region ${one.region}, ${one.state}, ${tokens(one.size)}`}
              style={{ flexGrow: one.size, background: LOOKS[one.state] }}
            />
          ))}
          {open.size > 0 && (
            <span
              className="min-w-0.5 rounded-xs opacity-50"
              title={`Not divided yet, ${tokens(open.size)}`}
              style={{ flexGrow: open.size, background: LOOKS["not divided yet"] }}
            />
          )}
        </div>
        <div className="text-soft mt-0.5 flex gap-0.5 text-[12px]">
          {leaving > 0 && (
            <span className="border-line min-w-0 truncate border-t-2 pt-0.5" style={{ flex: `${leaving} 1 0` }}>
              could leave at a cut
            </span>
          )}
          <span
            className="border-ink min-w-0 truncate border-t-2 pt-0.5"
            style={{ flex: `${Math.max(1, size(kept) + open.size)} 1 0` }}
          >
            kept by a cut made now
          </span>
        </div>
      </div>
      <p className="text-soft flex flex-wrap gap-x-4 text-[12px]">
        {states.map((one) => (
          <span key={one} className="inline-flex items-center gap-1.5">
            <i className="size-2.5 rounded-xs" style={{ background: LOOKS[one] }} /> {one}
          </span>
        ))}
        <span>
          A cut for room begins once {tokens(needed)} tokens could leave: {tokens(could)} could now. A big view is added
          after every {tokens(every)} tokens of work: {tokens(since)} since the last.
        </span>
      </p>
      <div>
        {regions.map((one) => (
          <button
            type="button"
            key={one.region}
            disabled={one.run === null}
            title={one.run === null ? undefined : "Open its learning"}
            className={`${line} enabled:hover:bg-well`}
            onClick={() => go({ call: null, step: one.run })}
          >
            <b className="font-medium">Region {one.region}</b>
            <span className="text-soft text-right tabular-nums">{tokens(one.size)}</span>
            <span className="truncate" style={{ color: LOOKS[one.state] }} title={one.waits ?? undefined}>
              {one.waits === null ? cap(one.state) : `Waits for ${one.waits}`}
            </span>
            <span className="text-soft truncate">{one.begins}</span>
          </button>
        ))}
        {open.size > 0 && (
          <div className={line}>
            <b className="font-medium">After them</b>
            <span className="text-soft text-right tabular-nums">{tokens(open.size)}</span>
            <span className="text-soft">Not divided yet</span>
            <span className="text-soft truncate">{open.begins}</span>
          </div>
        )}
      </div>
      <p className="text-soft text-[12px]">
        Tokens of its own thinking, roughly: only the name of a file or result it holds apart is counted. This is how
        its context stands now, which may be a step on from this call.
      </p>
    </section>
  );
}
