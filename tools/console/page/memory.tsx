/** The chat's memory: every memory in a list and on a map, one read whole, now or at any time before. */

import { Search } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Virtuoso } from "react-virtuoso";
import type {
  Details,
  End,
  EntryShown,
  History,
  InView,
  Look,
  MemoryRow,
  MemoryShown,
  Step,
  Through,
} from "../types.ts";
import { Chip, Choice, clock, Drawer, Empty, Failed, Fold, field, named, Shown, Time, useKept } from "./bits.tsx";
import { go, useChat, useOf, useOfMemory, usePlace, useSteps } from "./data.ts";
import { Value } from "./yaml.tsx";

// (three.js, read only when the map is opened)
const Map3d = lazy(() => import("./map.tsx"));

export function MemoryTab() {
  const { at, memory } = usePlace();
  const [map, setMap] = useKept("map", "yes");
  const [lit, setLit] = useState<number | null>(null);
  const now = useOfMemory<MemoryRow[]>("memories");
  const steps = useSteps();
  const history = useOfMemory<History>("history", {}, map === "yes" || at !== null);
  /** how many of the times it was written to have been */
  const done = at === null ? (steps.data?.length ?? 0) : (steps.data ?? []).filter((one) => one.at <= at).length;
  const past = useMemo(
    () => (at === null || history.data === undefined ? undefined : listAfter(history.data, done)),
    [at, history.data, done],
  );
  const list = at === null ? now : { data: past, error: history.error };
  const looks = useOf<Look[]>("looks").data ?? [];
  if (steps.error !== null) {
    return <Failed error={steps.error} />;
  }
  return (
    <div className="flex h-full flex-col">
      <div className="border-line flex items-center gap-4 border-b px-4 py-1.5">
        <When steps={steps.data ?? []} />
        {looks.length > 0 && <Looks looks={looks} lit={lit} set={setLit} />}
        <label className="flex items-center gap-1.5 whitespace-nowrap">
          <input type="checkbox" checked={map === "yes"} onChange={(e) => setMap(e.target.checked ? "yes" : "no")} />{" "}
          Map
        </label>
      </div>
      <div className="flex min-h-0 flex-1">
        <Drawer name="memories" at="left" first="288px" most="35%">
          <Shown of={list}>{(rows) => <List rows={rows} />}</Shown>
        </Drawer>
        {map === "yes" && (
          <div className="min-w-0 flex-1">
            <MapOf history={history} steps={done} lit={lit} />
          </div>
        )}
        {map === "yes" && memory !== null && (
          <Drawer name="memory" at="right" first="440px">
            <section className="min-h-0 flex-1 overflow-y-auto p-4">
              <Whole id={memory} />
            </section>
          </Drawer>
        )}
        {map !== "yes" && (
          <section className="min-w-0 flex-1 overflow-y-auto p-4">
            {memory === null ? <Empty>Pick a memory to read it.</Empty> : <Whole id={memory} />}
          </section>
        )}
      </div>
    </div>
  );
}

/** The memories there were after so many of the steps, the newest first. (Their summaries then are read as one is opened.) */
function listAfter({ nodes, links }: History, steps: number): MemoryRow[] {
  const there = ({ came, went }: Through): boolean => came < steps && (went === null || went >= steps);
  const held = new Map<string, number>();
  for (const one of links) {
    if (one.kind === "holds" && there(one)) {
      held.set(one.from, (held.get(one.from) ?? 0) + 1);
    }
  }
  return nodes
    .filter((one) => one.is === "memory" && there(one))
    .toSorted((a, b) => b.came - a.came)
    .map(({ id, title, kind, came }) => ({
      ...{ id, title, kind, line: "", created: came, visible: true },
      entries: held.get(id) ?? 0,
    }));
}

/** The memory at any of the times it was written to. */
function When({ steps }: { steps: Step[] }) {
  const { chat } = useChat();
  const { at } = usePlace();
  const shown = at === null ? steps.length : steps.filter((one) => one.at <= at).length;
  const step = steps[shown - 1];
  return (
    <label className="flex min-w-0 flex-1 items-center gap-3">
      <input
        type="range"
        className="accent-accent min-w-24 flex-1"
        min={0}
        max={steps.length}
        value={shown}
        onChange={(event) => {
          const to = Number(event.target.value);
          go({ at: to === steps.length ? null : to === 0 ? (steps[0]?.at ?? 1) - 0.001 : (steps[to - 1]?.at ?? null) });
        }}
      />
      <span className="text-soft w-64 truncate tabular-nums">
        {step === undefined
          ? "before anything was learned"
          : `${at === null ? "now, after " : "after "}${step.kind === "region" ? `region ${step.region ?? "since merged"}` : "the dreamer"}, ${clock(step.at, chat.zone)}`}
      </span>
    </label>
  );
}

/** One of the times memory was chosen for the thinker, to light on the map. */
function Looks({ looks, lit, set }: { looks: Look[]; lit: number | null; set: (to: number | null) => void }) {
  const { chat } = useChat();
  return (
    <Choice
      label="Light up what was brought to the thinker"
      className="w-72!"
      value={lit === null ? "" : String(lit)}
      none="Light up what the thinker was given…"
      set={(to) => {
        const look = looks.find((one) => String(one.id) === to);
        set(look?.id ?? null);
        go({ at: look?.began ?? null });
      }}
      of={looks.toReversed().map((one) => ({
        value: String(one.id),
        name: `${clock(one.began, chat.zone)} ${one.what.replace("choosing ", "")}: ${one.came}`,
      }))}
    />
  );
}

function List({ rows }: { rows: MemoryRow[] }) {
  const { memory } = usePlace();
  const [find, setFind] = useState("");
  const [kind, setKind] = useState("");
  const kinds = useMemo(() => [...new Set(rows.map((one) => one.kind))].toSorted(), [rows]);
  const words = find.toLowerCase();
  const shown = rows.filter(
    (one) => (kind === "" || one.kind === kind) && `${one.title} ${one.line} ${one.id}`.toLowerCase().includes(words),
  );
  return (
    <div className="flex h-full flex-col">
      <div className="space-y-1.5 p-2">
        <div className="relative">
          <Search size={13} className="text-soft absolute top-2.5 left-2" />
          <input
            aria-label="Find a memory"
            className={`${field} pl-7!`}
            placeholder="Find a memory"
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
        </div>
        <Choice label="Kind" value={kind} set={setKind} none={`Every kind (${rows.length})`} of={named(kinds)} />
      </div>
      <Virtuoso
        className="flex-1"
        data={shown}
        computeItemKey={(_, one) => one.id}
        itemContent={(_, one) => (
          <button
            type="button"
            className={`border-line block w-full border-b px-3 py-1.5 text-left ${one.id === memory ? "bg-accent/12" : "hover:bg-well"}`}
            onClick={() => go({ memory: one.id })}
          >
            <div className={`truncate font-medium ${one.visible ? "" : "text-soft"}`}>{one.title}</div>
            <div className="text-soft truncate text-[12px]">
              {one.kind}, {one.entries} {one.entries === 1 ? "entry" : "entries"}
              {one.line !== "" && `. ${one.line}`}
            </div>
          </button>
        )}
      />
    </div>
  );
}

const NONE: Details[] = [];
type MapGiven = { history: { data: History | undefined; error: Error | null }; steps: number; lit: number | null };
function MapOf({ history, steps, lit }: MapGiven) {
  const { memory, at } = usePlace();
  const [follow, setFollow] = useKept("map in view", "no");
  const came = useOf<Details[]>("came", { id: lit }, "kept", lit !== null).data;
  const inView = useOf<InView | null>("in-view", { at }, at === null ? undefined : "kept", follow === "yes").data;
  // what a look brought, where one is picked; else what the thinker had then
  const had = useMemo(
    () =>
      follow === "yes"
        ? [
            ...(inView?.memories ?? []).map((id) => ({ memory: id, how: "" })),
            ...(inView?.starts ?? []).map((id) => ({ memory: id, how: "root" })),
          ]
        : NONE,
    [follow, inView],
  );
  return (
    <Shown of={history}>
      {(data) => (
        <Suspense fallback={<Empty>Drawing the map…</Empty>}>
          <Map3d
            history={data}
            steps={steps}
            picked={memory}
            came={lit === null ? had : (came ?? NONE)}
            oneLook={lit !== null}
            follow={follow === "yes"}
            setFollow={(to) => setFollow(to ? "yes" : "no")}
          />
        </Suspense>
      )}
    </Shown>
  );
}

// -- one memory ------------------------------------------------------------------------------------------------------

const Ends = ({ ends }: { ends: End[] }) =>
  ends.map((end) => (
    <Chip key={end.id} title={end.title} onClick={end.memory === null ? undefined : () => go({ memory: end.memory })}>
      {end.title}
    </Chip>
  ));
function Ties({ ties, from = [] }: { ties: Record<string, End[]>; from?: End[] }) {
  const all = [...(from.length === 0 ? [] : [["from", from] as const]), ...Object.entries(ties)];
  return all.map(([name, ends]) => (
    <div key={name} className="text-soft flex flex-wrap items-center gap-1 text-[12px]">
      {name.replaceAll("_", " ")} <Ends ends={ends} />
    </div>
  ));
}
const Attrs = ({ attrs }: { attrs: Record<string, string> }) =>
  Object.entries(attrs).map(([name, value]) => (
    <Chip key={name} title={`${name}: ${value}`}>
      {name === "kind" ? value : `${name}: ${value}`}
    </Chip>
  ));

/** Brought into sight as it is first drawn, and lit for a moment. */
function inSight(of: HTMLElement | null): void {
  of?.scrollIntoView({ block: "center" });
  of?.animate([{ backgroundColor: "color-mix(in srgb, var(--color-accent) 25%, transparent)" }, {}], 2000);
}

function Entries({ title, entries }: { title: string; entries: EntryShown[] }) {
  const { entry } = usePlace();
  return entries.length === 0 ? null : (
    <div>
      <h3 className="mb-1 font-semibold">
        {title} <span className="text-soft font-normal">{entries.length}</span>
      </h3>
      <ul className="space-y-2">
        {entries.map((one) => (
          <li key={one.id} ref={one.id === entry ? inSight : null} className="border-line border-l-2 pl-2.5">
            <p className="text-[14px] leading-[21px]">{one.text}</p>
            <div className="flex flex-wrap items-center gap-1.5">
              <Time at={one.learned} />
              <Attrs attrs={one.attrs} />
            </div>
            <Ties ties={one.ties} from={one.from} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A value once it has stayed as it is for a moment. (The store at another time takes a second to make.) */
function useSettled<T>(value: T): T {
  const [settled, set] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => set(value), 350);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

function Whole({ id }: { id: string }) {
  const at = useSettled(usePlace().at);
  const got = useOfMemory<MemoryShown>("memory", { id, at });
  const into = /merged this memory into another: (.+)$/.exec(got.error?.message ?? "")?.[1];
  if (into !== undefined) {
    return (
      <p>
        The dreamer merged this memory into another. <Chip onClick={() => go({ memory: into })}>Open that one</Chip>
      </p>
    );
  }
  return (
    <Shown of={got}>
      {(it) => (
        <article className="space-y-4">
          <header className="space-y-1.5">
            <h2 className="text-[16px] font-semibold break-words">{it.title}</h2>
            <div className="flex flex-wrap gap-1">
              <Attrs attrs={it.attrs} />
            </div>
          </header>
          {it.summary !== "" && <p className="text-[14px] leading-[22px] whitespace-pre-wrap">{it.summary}</p>}
          <Fold head="Its shorter summaries">
            <p>{it.gist}</p>
            <p className="text-soft mt-1">{it.line}</p>
          </Fold>
          <Ties ties={it.ties} />
          <Entries title="First look" entries={it.firstLook} />
          <Entries title="Entries" entries={it.entries} />
          <Entries title="Added later" entries={it.addedLater} />
          <Fold head={it.history.length === 300 ? "Its last 300 changes" : `Its history, ${it.history.length} changes`}>
            <ul className="space-y-1">
              {it.history.map((one, n) => (
                <li key={n}>
                  <Fold
                    head={
                      <>
                        <Time at={one.at} /> {one.kind} by the {one.actor}
                        {one.entry !== null && <span className="text-soft">: {one.entry.slice(0, 80)}</span>}
                      </>
                    }
                  >
                    <Value of={one.note} />
                  </Fold>
                </li>
              ))}
            </ul>
          </Fold>
        </article>
      )}
    </Shown>
  );
}
