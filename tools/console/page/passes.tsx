/** Learning and the dreamer, from a distance: every region learned, every first look and every look of the dreamer's, a
 * line each, with what waits. Any of them opens whole. */

import { Tabs } from "radix-ui";
import type { ReactNode } from "react";
import type { DreamArea, DreamLook, FirstLookRow, LearnRun, Status } from "../types.ts";
import { clock, Empty, Fold, money, Shown, span, Time } from "./bits.tsx";
import { go, useChat, useOf, usePlace } from "./data.ts";

type Ran = { id: number; began: number; ended: number | null; how: string | null; error: string | null };

/** What had begun by the moment looked at, and as it then stood. */
function useBy() {
  const { at } = usePlace();
  return <T extends Ran>(all: T[]): T[] =>
    at === null
      ? all
      : all
          .filter((one) => one.began <= at)
          .map((one) => (one.ended !== null && one.ended > at ? { ...one, ended: null, how: null } : one));
}
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const mean = (all: Ran[]): string => {
  const took = all.flatMap((one) => (one.how === "done" && one.ended !== null ? [one.ended - one.began] : []));
  return took.length === 0 ? "" : `, ${span(took.reduce((sum, one) => sum + one, 0) / took.length)} each`;
};
const cost = (all: { usd: number }[]): string => money(all.reduce((sum, one) => sum + one.usd, 0));

/** How long a thing took, or that it is going, or how it went wrong. */
const Took = ({ run }: { run: Ran }) => (
  <span
    className={`tabular-nums ${run.how === null ? "text-accent" : run.how === "done" ? "text-soft" : "text-warn"}`}
    title={run.error ?? undefined}
  >
    {run.ended === null ? "under way" : `${run.how === "done" ? "" : `${run.how}, `}${span(run.ended - run.began)}`}
  </span>
);

const Page = ({ about, children }: { about: ReactNode; children: ReactNode }) => (
  <div className="h-full overflow-y-auto">
    <div className="mx-auto max-w-5xl space-y-3 px-4 py-3">
      <p className="text-soft">{about}</p>
      {children}
    </div>
  </div>
);
/** (a row is itself pressed, so its time is not) */
function When({ at }: { at: number }) {
  const { chat } = useChat();
  return (
    <span className="text-soft text-right text-[12px] tabular-nums" title={clock(at, chat.zone, "day")}>
      {clock(at, chat.zone)}
    </span>
  );
}
const open = (step: number) => () => go({ step });
/** A line that opens what it is about, laid out in the columns of its list. */
const Row = ({ step, columns, children }: { step: number; columns: string; children: ReactNode }) => (
  <button
    type="button"
    className={`hover:bg-well grid w-full items-center gap-x-3 rounded-md px-2 py-1 text-left ${columns}`}
    onClick={open(step)}
  >
    {children}
  </button>
);

// -- learning ----------------------------------------------------------------------------------------------------------

export function LearningTab() {
  const { view } = usePlace();
  const runs = useOf<LearnRun[]>("learn-runs");
  const looks = useOf<FirstLookRow[]>("first-looks");
  const by = useBy();
  const tab =
    "text-soft data-[state=active]:bg-accent/12 data-[state=active]:text-ink hover:text-ink rounded-md px-2.5 py-1";
  return (
    <Tabs.Root value={view ?? "regions"} onValueChange={(to) => go({ view: to })} className="flex h-full flex-col">
      <Tabs.List aria-label="Learning" className="border-line flex gap-1 border-b px-3 py-1.5">
        <Tabs.Trigger value="regions" className={tab}>
          Regions {runs.data !== undefined && <span className="text-soft">{by(runs.data).length}</span>}
        </Tabs.Trigger>
        <Tabs.Trigger value="looks" className={tab}>
          First looks {looks.data !== undefined && <span className="text-soft">{by(looks.data).length}</span>}
        </Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="regions" className="min-h-0 flex-1">
        <Shown of={runs}>{(all) => <Regions runs={by(all)} />}</Shown>
      </Tabs.Content>
      <Tabs.Content value="looks" className="min-h-0 flex-1">
        <Shown of={looks}>{(all) => <Looks looks={by(all)} />}</Shown>
      </Tabs.Content>
    </Tabs.Root>
  );
}

/** Each step's colour in a region's bar; a step not here was a wait. */
const STEPS: Record<string, string> = {
  jotting: "var(--saw-memory)",
  filing: "var(--saw-work)",
  linking: "var(--saw-sources)",
  reinforcing: "var(--saw-arrived)",
  summarising: "var(--saw-results)",
};

function Regions({ runs }: { runs: LearnRun[] }) {
  const { at } = usePlace();
  const queue = useOf<Status>("status", {}, undefined, at === null).data?.queue;
  const waiting = at === null ? (queue?.regions.filter((one) => one.waits !== null) ?? []) : [];
  if (runs.length === 0 && waiting.length === 0) {
    return <Empty>Nothing has been learned yet: a region is learned once the thinker has worked past it.</Empty>;
  }
  const done = runs.filter((one) => one.how === "done");
  // (every bar is to one scale; a run far longer than the rest fills its line rather than flattening them)
  const lasted = runs.map((one) => (one.ended ?? Date.now() / 1000) - one.began).toSorted((a, b) => a - b);
  const scale = Math.max(lasted[Math.floor(lasted.length * 0.95)] ?? 1, 0.001);
  return (
    <Page about={`${plural(done.length, "region")} learned${mean(runs)}, ${cost(runs)} in all`}>
      {waiting.length > 0 && <Waiting regions={waiting} />}
      <div className="text-soft flex flex-wrap gap-x-4 px-2 text-[12px]">
        {[...Object.entries(STEPS), ["waiting", "var(--line)"] as const]
          // (a step no region shown here took is not in the key)
          .filter(([name]) => name === "waiting" || runs.some((run) => run.steps.some((one) => one.what === name)))
          .map(([name, colour]) => (
            <span key={name} className="inline-flex items-center gap-1.5">
              <i className="size-2.5 rounded-xs" style={{ background: colour }} /> {name}
            </span>
          ))}
      </div>
      <div>
        {runs.map((run) => (
          <Row key={run.id} step={run.id} columns="grid-cols-[84px_minmax(80px,1fr)_110px_150px_60px_64px]">
            <b className="font-medium">Region {run.region}</b>
            <Bar run={run} scale={scale} />
            <Took run={run} />
            <span className="text-soft truncate">
              {run.wrote !== null &&
                `${plural(run.wrote.entries, "entry", "entries")}, ${plural(run.wrote.links, "tie")}`}
            </span>
            <span className="text-soft text-right tabular-nums">{money(run.usd)}</span>
            <When at={run.began} />
          </Row>
        ))}
      </div>
    </Page>
  );
}

/** The regions still to be learned, and what each waits for. */
export const Waiting = ({ regions }: { regions: { region: number; waits: string | null }[] }) => (
  <ul className="bg-card border-line rounded-lg border px-3 py-2">
    {regions.map((one) => (
      <li key={one.region} className="flex gap-3 py-0.5">
        <b className="w-20 shrink-0 font-medium">Region {one.region}</b>
        {one.waits === null ? (
          <span className="text-accent">being learned</span>
        ) : (
          <span className="text-soft">waits for {one.waits}</span>
        )}
      </li>
    ))}
  </ul>
);

/** A region's steps, one after another and beside each other, as long as each took. */
function Bar({ run, scale }: { run: LearnRun; scale: number }) {
  const place = (from: number, to: number) => ({
    left: `${Math.min(100, ((from - run.began) / scale) * 100)}%`,
    width: `max(2px, ${Math.min(100, ((to - from) / scale) * 100)}%)`,
  });
  const now = run.ended ?? Date.now() / 1000;
  // (where a region's linking ran beside its reinforcing, each takes half the bar's height)
  const beside = run.steps.some((one) => one.what === "reinforcing");
  return (
    <span className="relative block h-3 overflow-hidden">
      <i className="bg-line absolute inset-y-1 rounded-xs" style={place(run.began, now)} />
      {run.steps
        .filter((one) => one.what in STEPS)
        .map((one) => (
          <i
            key={one.id}
            title={`${one.what}, ${span((one.ended ?? now) - one.began)}`}
            className={`absolute rounded-xs ${beside && one.what === "linking" ? "top-0 h-[5px]" : one.what === "reinforcing" ? "bottom-0 h-[5px]" : "inset-y-0"}`}
            style={{ background: STEPS[one.what], ...place(one.began, one.ended ?? now) }}
          />
        ))}
    </span>
  );
}

function Looks({ looks }: { looks: FirstLookRow[] }) {
  if (looks.length === 0) {
    return (
      <Empty>Nothing has been looked at yet: each thing the thinker meets for the first time gets a first look.</Empty>
    );
  }
  const read = looks.filter((one) => !one.known);
  const known = looks.length - read.length;
  return (
    <Page
      about={`${plural(read.length, "thing")} read${mean(read)}, ${cost(looks)} in all${known > 0 ? `; ${known} more were empty or already known, so not read` : ""}`}
    >
      <div>
        {looks.map((one) => (
          <Row
            key={one.id}
            step={one.id}
            columns="grid-cols-[70px_minmax(100px,1fr)_minmax(100px,1.4fr)_64px_110px_60px_64px]"
          >
            <span className="text-soft">{one.kind}</span>
            <span className={`truncate font-mono text-[12px] ${one.known ? "text-soft" : ""}`} title={one.name}>
              {one.name}
            </span>
            <span className="text-soft truncate" title={one.whatItIs}>
              {one.known ? "not read" : one.whatItIs}
            </span>
            <span className="text-soft">{one.notes > 0 && plural(one.notes, "note")}</span>
            <Took run={one} />
            <span className="text-soft text-right tabular-nums">{one.usd > 0 && money(one.usd)}</span>
            <When at={one.began} />
          </Row>
        ))}
      </div>
    </Page>
  );
}

// -- the dreamer -------------------------------------------------------------------------------------------------------

export function DreamerTab() {
  const by = useBy();
  const { at } = usePlace();
  const looks = useOf<DreamLook[]>("dream-looks");
  const next = useOf<Status>("status", {}, undefined, at === null).data?.queue?.dreamer;
  return (
    <Shown of={looks}>
      {(every) => {
        const all = by(every);
        const [further, looked] = [true, false].map((is) =>
          all.filter((one) => one.followUp === is && one.how === "done"),
        ) as [DreamLook[], DreamLook[]]; // cast: one for each
        const due =
          at === null && next != null
            ? `The next look comes once ${next.every} regions have settled: ${next.settled} so far.`
            : "";
        return all.length === 0 ? (
          <Empty>The dreamer has not looked yet. {due}</Empty>
        ) : (
          <Page
            about={`${plural(looked.length, "look")}${mean(looked)}, ${plural(further.length, "follow-up")}${mean(further)}, ${cost(all)} in all. ${due}`}
          >
            {all.map((look) => (
              <DreamCard key={look.id} look={{ ...look, areas: by(look.areas) }} />
            ))}
          </Page>
        );
      }}
    </Shown>
  );
}

const didOf = (areas: DreamArea[]): [string, number][] => {
  const all = new Map<string, number>();
  for (const [name, n] of areas.flatMap((one) => Object.entries(one.did))) {
    all.set(name, (all.get(name) ?? 0) + n);
  }
  return [...all].toSorted((a, b) => b[1] - a[1]);
};
const inWords = (did: [string, number][]): string =>
  did.map(([name, n]) => `${n} × ${name.replaceAll("_", " ")}`).join(", ") || "changed nothing";

function DreamCard({ look }: { look: DreamLook }) {
  return (
    <section className="bg-card border-line space-y-1 rounded-lg border px-3 py-2">
      <div className="flex items-baseline gap-3">
        <button type="button" className="hover:text-accent font-medium" onClick={open(look.id)}>
          {look.followUp ? "A follow-up" : look.regions === null ? "A look" : `Over ${plural(look.regions, "region")}`}
        </button>
        <span className="text-soft min-w-0 flex-1 truncate">{inWords(didOf(look.areas))}</span>
        <Took run={look} />
        <span className="text-soft tabular-nums">{money(look.usd)}</span>
        <Time at={look.began} />
      </div>
      {look.error !== null && <p className="text-bad">{look.error}</p>}
      {look.areas.length > 0 && (
        <Fold head={plural(look.areas.length, "area")} open={look.ended === null}>
          {look.areas.map((area) => (
            <Row key={area.id} step={area.id} columns="grid-cols-[64px_100px_minmax(80px,1fr)_110px]">
              <span>Area {area.area}</span>
              <span className="text-soft">{plural(area.memories, "memory", "memories")}</span>
              <span className="text-soft truncate">
                {area.ended === null ? "" : inWords(Object.entries(area.did))}
                {area.notDone > 0 && <span className="text-warn">, {area.notDone} could not be done</span>}
              </span>
              <Took run={area} />
            </Row>
          ))}
        </Fold>
      )}
    </section>
  );
}
