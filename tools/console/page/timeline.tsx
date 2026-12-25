/** What every part was doing over time, and how long each kind of thing takes. */

import { useEffect, useMemo, useRef, useState } from "react";
import { DataSet } from "vis-data/peer";
import { Timeline, type TimelineOptions } from "vis-timeline/peer";
import type { Span } from "../types.ts";
import { clock, isWait, Shown, span } from "./bits.tsx";
import { go, useChat, useOf, usePlace } from "./data.ts";

const LANES = ["thinker", "speaker", "curator", "learning", "background", "dreamer"];
/** The most bars drawn at once: the longest in sight. */
const MOST = 900;

export function TimelineTab() {
  // (every thing ever done, so while it goes it is read again every five seconds, and not at each change)
  const { chat, version } = useChat();
  const spans = useOf<Span[]>(
    "spans",
    {},
    chat.state === "going" ? "going" : version,
    true,
    chat.state === "going" ? 5000 : false,
  );
  return (
    <Shown of={spans}>
      {(all) => (
        <div className="grid h-full grid-rows-[minmax(0,3fr)_minmax(0,2fr)]">
          <Lanes spans={all} />
          <Times spans={all} />
        </div>
      )}
    </Shown>
  );
}

/** How long each thing spent only waiting, by its id, and the wait of its that is on now or was the longest. */
function waitsWithin(spans: Span[]): Map<number, { took: number; most: Span }> {
  const waits = new Map<number, { took: number; most: Span }>();
  const now = Date.now() / 1000;
  const took = (one: Span): number => (one.ended ?? now) - one.began;
  for (const one of spans) {
    if (one.within !== null && isWait(one.what)) {
      const had = waits.get(one.within);
      const most = had === undefined || one.ended === null || took(one) > took(had.most) ? one : had.most;
      waits.set(one.within, { took: (had?.took ?? 0) + took(one), most });
    }
  }
  return waits;
}

function Lanes({ spans }: { spans: Span[] }) {
  const { chat } = useChat();
  const { at } = usePlace();
  const holder = useRef<HTMLDivElement>(null);
  const drawn = useRef<{ timeline: Timeline; draw: () => void } | null>(null);
  // (kept beside, since the timeline is made once and draws again as it is moved)
  const newest = useRef(spans);

  useEffect(() => {
    if (holder.current === null) {
      return;
    }
    const items = new DataSet<{
      id: number;
      group: string;
      start: number;
      end: number;
      content: string;
      title: string;
      className: string;
    }>();
    const ends = newest.current.map((one) => (one.ended ?? Date.now() / 1000) * 1000);
    const last = Math.max(...ends, 0);
    const timeline = new Timeline(
      holder.current,
      items,
      LANES.map((id) => ({ id, content: id === "background" ? "first looks" : id })),
      {
        height: "100%",
        start: Math.max(last - 10 * 60_000, Math.min(...newest.current.map((one) => one.began * 1000)) - 2000),
        end: last + 20_000,
        orientation: "top",
        margin: { item: { horizontal: 0, vertical: 2 }, axis: 4 },
        zoomMin: 500,
        zoomKey: "metaKey",
        horizontalScroll: true,
        verticalScroll: true,
        format: {
          minorLabels: (date: Date, scale: string) =>
            clock(Number(date) / 1000, chat.zone, /second/.test(scale) ? "time" : "short"),
          majorLabels: (date: Date) => clock(Number(date) / 1000, chat.zone, "day"),
        },
      } as TimelineOptions, // cast: a label may be given by a function, which its types leave out
    );
    // only what is in sight, and wide enough to be seen
    const draw = (): void => {
      const { start, end } = timeline.getWindow();
      const [from, to] = [start.getTime() / 1000, end.getTime() / 1000];
      const now = Date.now() / 1000;
      const waits = waitsWithin(newest.current);
      const shown = newest.current
        .filter((one) => one.within !== null && one.began < to && (one.ended ?? now) > from)
        .map((one) => ({ ...one, took: (one.ended ?? now) - one.began }))
        .filter((one) => one.took > (to - from) / 1500)
        .toSorted((a, b) => b.took - a.took)
        .slice(0, MOST)
        .map((one) => {
          // (a thing that is waiting, or was for most of its time, says so: a cut waits for what leaves to be learned)
          const wait = waits.get(one.id);
          const waited = wait !== undefined && (wait.most.ended === null || wait.took > one.took / 2);
          return { ...one, waited, name: waited ? `${wait.most.what}, ${one.what}` : one.what };
        })
        .map((one) => ({
          id: one.id,
          group: one.who,
          start: one.began * 1000,
          end: (one.began + one.took) * 1000,
          content: one.name,
          title: `${one.name}, ${span(one.took)}`,
          className: [
            one.waited || isWait(one.what) ? "wait" : "",
            one.how === "failed" ? "failed" : "",
            one.ended === null ? "going" : "",
          ].join(" "),
        }));
      const keep = new Set(shown.map((one) => one.id));
      items.remove(items.getIds().filter((id) => !keep.has(Number(id))));
      items.update(shown);
    };
    timeline.on("rangechanged", draw);
    timeline.on("select", ({ items: [id] }: { items: number[] }) => id !== undefined && go({ step: id }));
    draw();
    drawn.current = { timeline, draw };
    return () => {
      timeline.destroy();
      drawn.current = null;
    };
  }, [chat.zone]);

  useEffect(() => {
    newest.current = spans;
    drawn.current?.draw();
  }, [spans]);
  useEffect(() => {
    const timeline = drawn.current?.timeline;
    if (timeline === undefined || at === null) {
      return;
    }
    timeline.addCustomTime(at * 1000, "at");
    timeline.moveTo(at * 1000);
    return () => {
      timeline.removeCustomTime("at");
    };
  }, [at]);

  return (
    <div className="flex min-h-0 flex-col p-3">
      <p className="text-soft pb-1.5 text-[12px]">
        Drag to move, hold ⌘ and scroll to zoom, press a bar to open it. Grey is waiting.
      </p>
      <div ref={holder} className="min-h-0 flex-1" />
    </div>
  );
}

/** How long each kind of thing takes, the most time in all first. */
function Times({ spans }: { spans: Span[] }) {
  const [by, setBy] = useState<"total" | "middle" | "longest">("total");
  const rows = useMemo(() => {
    const kinds = new Map<string, { who: string; what: string; took: number[]; longest: number; id: number }>();
    const waits = waitsWithin(spans);
    for (const { id, within, who, what, began, ended } of spans) {
      if (within === null || ended === null) {
        continue;
      }
      // (a wait has a line of its own, and is not counted in what waited)
      const took = Math.max(0, ended - began - (waits.get(id)?.took ?? 0));
      const kind = kinds.get(`${who} ${what}`) ?? { who, what, took: [], longest: -1, id };
      kind.took.push(took);
      if (took > kind.longest) {
        kind.longest = took;
        kind.id = id;
      }
      kinds.set(`${who} ${what}`, kind);
    }
    return [...kinds.values()]
      .map(({ took, ...kind }) => ({
        ...kind,
        times: took.length,
        total: took.reduce((sum, one) => sum + one, 0),
        middle: took.toSorted((a, b) => a - b)[Math.floor(took.length / 2)] ?? 0,
      }))
      .toSorted((a, b) => b[by] - a[by]);
  }, [spans, by]);
  const cell = "px-3 py-0.5 text-left whitespace-nowrap tabular-nums";
  const head = (name: typeof by, label: string) => (
    <th className={`${cell} font-normal`}>
      <button
        type="button"
        className={by === name ? "text-ink underline" : "hover:text-ink"}
        onClick={() => setBy(name)}
      >
        {label}
      </button>
    </th>
  );
  return (
    <div className="border-line overflow-auto border-t">
      <table>
        <thead className="text-soft bg-page sticky top-0 text-[12px]">
          <tr>
            <th className={`${cell} font-normal`}>Part</th>
            <th className={`${cell} font-normal`}>What it did</th>
            <th className={`${cell} font-normal`}>Times</th>
            {head("middle", "Usually takes")}
            {head("longest", "Longest")}
            {head("total", "In all")}
          </tr>
        </thead>
        <tbody>
          {rows.map((one) => (
            <tr key={`${one.who} ${one.what}`} className="hover:bg-well">
              <td className={`${cell} text-soft`}>{one.who}</td>
              <td className={cell}>{one.what}</td>
              <td className={cell}>{one.times}</td>
              <td className={cell}>{span(one.middle)}</td>
              <td className={cell}>
                <button type="button" className="hover:text-accent" onClick={() => go({ step: one.id })}>
                  {span(one.longest)}
                </button>
              </td>
              <td className={cell}>{span(one.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
