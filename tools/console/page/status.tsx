/** The whole harness at a glance: each part, what it is doing and last did, what is queued, and what went wrong. */

import { type ReactNode, useEffect, useState } from "react";
import type { Now, Status } from "../types.ts";
import { age, cap, count, isWait, Shown, span, Time } from "./bits.tsx";
import { go, type Tab, useChat, useOf } from "./data.ts";
import { Waiting } from "./passes.tsx";

const isRest = (what: string): boolean => what === "at rest";
/** Which part a thing is of, as this page has them. (The first looks and the front's summaries are both begun by the
 * work beside the thinker.) */
const PARTS: { name: string; tab: Tab; view?: string; has: (one: Now) => boolean; does: string }[] = [
  {
    name: "Thinker",
    tab: "thinker",
    has: ({ who }) => who === "thinker" || who === "curator",
    does: "does the work, with memory chosen for it",
  },
  { name: "Speaker", tab: "speaker", has: ({ who }) => who === "speaker", does: "talks with you" },
  {
    name: "First looks",
    tab: "learning",
    view: "looks",
    has: ({ what }) => what === "a first look",
    does: "reads each new thing the thinker meets",
  },
  {
    name: "Learning",
    tab: "learning",
    has: ({ who, what }) => who === "learning" || what === "summarising a region for the front",
    does: "turns finished regions into memory",
  },
  { name: "Dreamer", tab: "dreamer", has: ({ who }) => who === "dreamer", does: "tidies older memory" },
];

export function StatusTab() {
  const status = useOf<Status>("status");
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return <Shown of={status}>{(now) => <Overview now={now} />}</Shown>;
}

function Overview({ now }: { now: Status }) {
  const { chat } = useChat();
  const live = chat.state === "going";
  // (what a process that died was in the middle of is not under way)
  const going = live ? now.going : [];
  const { queue } = now;
  const parts = PARTS.filter((one) => one.tab !== "speaker" || chat.internal);
  const busy = parts.filter((part) => workOf(going.filter(part.has)).length > 0);
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-4 px-4 py-4">
        <p className="text-[15px]">
          {live
            ? busy.length === 0
              ? "Running, and nothing is at work: it waits for a message."
              : `Running: ${busy.map((one) => one.name.toLowerCase()).join(", ")} at work.`
            : chat.state === "failed"
              ? "Stopped by something that went wrong. Nothing is running."
              : "Paused. Nothing is running; what is below is where it will carry on from."}
        </p>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-3">
          {parts.map((part) => (
            <Part key={part.name} part={part} going={going.filter(part.has)} now={now} />
          ))}
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] items-start gap-4">
          <Section title="Regions to learn">
            {queue === null || queue.regions.length === 0 ? (
              <p className="text-soft">None waiting.</p>
            ) : (
              <Waiting regions={live ? queue.regions : queue.regions.map(stopped)} />
            )}
          </Section>
          <Section title={live ? "Asked of a model now" : "Last trouble"}>
            {live && <Calls calls={now.calls} />}
            {!live && now.troubles.length === 0 && <p className="text-soft">None lately.</p>}
            {live && now.troubles.length > 0 && <h2 className="pt-2 font-medium">Trouble lately</h2>}
            {now.troubles.map((one) => (
              <div key={`${one.at} ${one.what}`} className="flex items-baseline gap-2">
                <Time at={one.at} />
                <button
                  type="button"
                  disabled={one.call === null}
                  className="enabled:hover:text-accent min-w-0 flex-1 truncate text-left"
                  title={one.what}
                  onClick={() => go({ call: one.call })}
                >
                  <b className="font-medium">{one.part}</b> <span className="text-warn">{one.what}</span>
                </button>
              </div>
            ))}
          </Section>
        </div>
      </div>
    </div>
  );
}
const stopped = (one: { region: number; waits: string | null }) => ({
  ...one,
  waits: one.waits ?? "the chat to be carried on",
});

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="space-y-1.5">
    <h2 className="font-medium">{title}</h2>
    {children}
  </section>
);

/** What is truly under way of these: neither a rest nor a wait, nor a thing whose only part now is a wait. */
function workOf(going: Now[]): Now[] {
  const over = new Set(going.map((one) => one.within));
  return going.filter((one) => !over.has(one.id) && !isWait(one.what));
}

function Part({ part, going, now }: { part: (typeof PARTS)[number]; going: Now[]; now: Status }) {
  const over = new Set(going.map((one) => one.within));
  // (what is at work inside a thing says more than the thing: but which region, only the thing says)
  const doing = going.filter((one) => !over.has(one.id));
  const atWork = doing.filter((one) => !isRest(one.what));
  const last = now.last.find(part.has);
  const size = now.context.find((one) => one.part === part.tab);
  const queued = queuedFor(part.name, now);
  return (
    <section
      className={`bg-card rounded-lg border px-3 py-2 ${workOf(going).length > 0 ? "border-accent" : "border-line"}`}
    >
      <button
        type="button"
        className="hover:text-accent flex w-full items-baseline gap-2 text-left"
        onClick={() => go({ tab: part.tab, view: part.view ?? null })}
      >
        <b className="shrink-0 text-[14px] font-semibold">{part.name}</b>
        <span className="text-soft truncate text-[12px]">{part.does}</span>
      </button>
      <div className="mt-1 space-y-0.5">
        {atWork.slice(0, 5).map((one) => (
          <button
            type="button"
            key={one.id}
            className="hover:text-accent flex w-full items-baseline gap-2 text-left"
            onClick={() => go({ step: one.id })}
          >
            <span className="min-w-0 flex-1 truncate">{saying(one, going)}</span>
            <span className="text-accent tabular-nums">
              {span(Math.max(0, Math.round(Date.now() / 1000 - one.began)))}
            </span>
          </button>
        ))}
        {atWork.length > 5 && <p className="text-soft">and {atWork.length - 5} more</p>}
        {atWork.length === 0 && <p>{doing.length > 0 ? "At rest" : "Not working"}</p>}
        {queued !== "" && <p className="text-soft">{queued}</p>}
        {last !== undefined && (
          <button
            type="button"
            className="text-soft hover:text-accent block w-full truncate text-left text-[12px]"
            onClick={() => go({ step: last.id })}
          >
            Last: {saying(last, [])}, {ago(last.ended ?? last.began)}
          </button>
        )}
        {size !== undefined && (
          <p className="text-soft text-[12px]">{count(size.tokens)} tokens in front of it when last asked</p>
        )}
      </div>
    </section>
  );
}

/** A thing in a few words: which one it is, or which one it is part of. */
function saying(one: Now, going: Now[]): string {
  const under = going.find((other) => other.id === one.within);
  const of = one.of || (under?.of ?? "");
  if (isWait(one.what) && under !== undefined) {
    return `${cap(one.what)}, ${under.what}${under.of === "" ? "" : `, ${under.of}`}`;
  }
  const what =
    one.what === "learning a region" || one.what === "looking over an area" || one.what === "a first look"
      ? ""
      : one.what === "running a call"
        ? "running"
        : one.what;
  return (
    cap([what, of].filter((part) => part !== "").join(one.what === "running a call" ? " " : ", ")) || cap(one.what)
  );
}
const ago = (at: number): string => (age(at) === "now" ? "just now" : `${age(at)} ago`);

function queuedFor(part: string, { queue }: Status): string {
  if (queue === null) {
    return "";
  }
  const { messages, looks, regions, dreamer } = queue;
  const unread = (n: number): string => (n === 0 ? "" : `${n} ${n === 1 ? "message" : "messages"} not taken in yet`);
  switch (part) {
    case "Thinker":
      return unread(messages.thinker);
    case "Speaker":
      return unread(messages.speaker);
    case "First looks":
      return looks.length === 0 ? "" : `${looks.length} not finished`;
    case "Learning":
      return regions.length === 0 ? "" : `${regions.length} ${regions.length === 1 ? "region" : "regions"} to learn`;
    case "Dreamer":
      return dreamer === null ? "" : `${dreamer.settled} of ${dreamer.every} regions settled towards its next look`;
    default:
      return "";
  }
}

const Calls = ({ calls }: { calls: Status["calls"] }) =>
  calls.length === 0 ? (
    <p className="text-soft">Nothing.</p>
  ) : (
    calls.map((one) => (
      <button
        type="button"
        key={one.id}
        className="hover:text-accent flex w-full items-baseline gap-2 text-left"
        onClick={() => go({ call: one.id })}
      >
        <b className="font-medium">{one.part}</b>
        <span className="text-soft min-w-0 flex-1 truncate">{one.model}</span>
        <span className="tabular-nums">{span(Math.max(0, Math.round(Date.now() / 1000 - one.began)))}</span>
      </button>
    ))
  );
