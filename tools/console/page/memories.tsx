/** Memories as a model was sent them, drawn from their XML: a card for each memory, its entries as text, and what is
 * said of each in small print. Any number opens what it stands for on the map. */

import { type ReactNode, useMemo, useState } from "react";
import { type Part, partIn } from "../memory-parts.ts";
import type { Numbered } from "../types.ts";
import { cap, Handle, Sent } from "./bits.tsx";
import { useNumbered } from "./data.ts";

const said = (of: Part, name: string): string | undefined => of.attributes.find(([one]) => one === name)?.[1];
/** What it points to, where it is only a pointer: a thing written out at another place in the model's context. */
const pointsTo = (of: Part | string): string | undefined =>
  typeof of === "string" || of.holds.length > 0 ? undefined : said(of, "ref");
/** What an element is known by, whichever of these names it has. */
const idOf = (of: Part): string => said(of, "id") ?? said(of, "handle") ?? "";
/** The words of each entry in it, by its number. */
const wordsIn = (of: Part): [string, string][] =>
  of.holds.flatMap((one) => (typeof one === "string" ? (of.tag === "entry" ? [[idOf(of), one]] : []) : wordsIn(one)));
/** Attributes said in a heading, or not worth a label. */
const HEADED = ["id", "handle", "ids", "handles", "kind", "about", "name", "path", "start", "end", "learned_at", "ref"];
const words = (name: string): string => name.replaceAll("_", " ");
const HANDLES = /^[EMSTC]\d+(, ?[EMSTC]\d+)*$/;
/** The most entries, and the most ties of one kind, shown until asked for more. */
const ENTRIES = 12;
const TIES = 4;

/** What each number stands for, and the words of those written out here. */
type Goes = { numbers: Numbered; words: Map<string, string> };
const Goto = ({ is, goes }: { is: string; goes: Goes }) => (
  <Handle is={is} numbers={goes.numbers} title={goes.words.get(is)} />
);

/** `call`: the call they were sent in, whose numbers they are shown by. */
export function Memories({ xml, call }: { xml: string; call: number }) {
  const [asSent, setAsSent] = useState(false);
  const top = useMemo(() => partIn(xml), [xml]);
  const words = useMemo(() => new Map(top === null ? [] : wordsIn(top)), [top]);
  const goes: Goes = { numbers: useNumbered({ call }), words };
  return (
    <div className="space-y-2">
      {top !== null && (
        <button type="button" className="text-accent text-[12px]" onClick={() => setAsSent(!asSent)}>
          {asSent ? "Show it as cards" : "Show it as it was sent"}
        </button>
      )}
      {top === null || asSent ? <Sent text={xml} lines={60} /> : <Drawn of={top} goes={goes} />}
    </div>
  );
}

function Drawn({ of, goes }: { of: Part; goes: Goes }): ReactNode {
  switch (of.tag) {
    case "memories":
      return <Inside of={of} goes={goes} />;
    case "entry":
      return <Entry of={of} goes={goes} />;
    case "memory":
      return (
        <Card
          of={of}
          goes={goes}
          head={said(of, "about") ?? said(of, "name") ?? said(of, "path") ?? cap(said(of, "kind") ?? "a memory")}
        />
      );
    case "stretch":
    case "recent_history":
      return <Card of={of} goes={goes} head={of.tag === "stretch" ? "A stretch of its work" : "Recent history"} />;
    default:
      return (
        <section>
          <h5 className="text-soft text-[12px]">{cap(words(of.tag))}</h5>
          <div className="border-line border-l-2 pl-2.5">
            <Labels of={of} goes={goes} />
            <Inside of={of} goes={goes} />
          </div>
        </section>
      );
  }
}

function Card({ of, goes, head }: { of: Part; goes: Goes; head: string }) {
  const handles = (idOf(of) || said(of, "ids") || said(of, "handles")) ?? said(of, "ref") ?? "";
  const times = [said(of, "start"), said(of, "end")].filter((one) => one !== undefined);
  return (
    <section className="bg-card border-line space-y-1.5 rounded-lg border px-3 py-2">
      <header className="flex flex-wrap items-baseline gap-x-2">
        <h4 className="min-w-0 font-semibold break-words">{head}</h4>
        <span className="text-soft text-[12px]">
          {[
            said(of, "kind"),
            handles !== "" && <Ties key="ties" of={handles.split(/, ?/)} goes={goes} />,
            times.join(" to "),
          ]
            .filter(Boolean)
            .flatMap((one, n) => (n === 0 ? [one] : [" · ", one]))}
        </span>
      </header>
      {said(of, "ref") !== undefined && (
        <p className="text-soft text-[12px]">Written out elsewhere in its context. Here is what has changed since.</p>
      )}
      <Labels of={of} goes={goes} />
      <Inside of={of} goes={goes} />
    </section>
  );
}

/** What an element holds: its words, its entries (the first of them, where there are many) and anything else. */
function Inside({ of, goes }: { of: Part; goes: Goes }) {
  const [all, setAll] = useState(false);
  const entries = of.holds.filter(
    (one) => typeof one !== "string" && one.tag === "entry" && pointsTo(one) === undefined,
  );
  const pointers = of.holds.flatMap((one) => pointsTo(one) ?? []);
  // (one more than the most is shown, not offered)
  const left = all || entries.length <= ENTRIES + 1 ? [] : entries.slice(ENTRIES);
  return (
    <div className="space-y-1.5">
      {of.holds
        .filter((one) => !left.includes(one) && pointsTo(one) === undefined)
        .map((one, n) =>
          typeof one === "string" ? (
            <p key={n} className="break-words whitespace-pre-wrap">
              {one.trim()}
            </p>
          ) : (
            <Drawn key={n} of={one} goes={goes} />
          ),
        )}
      {pointers.length > 0 && (
        <p className="text-soft text-[12px]">
          {of.tag !== "no_longer_in_memory" && "Also here, written out elsewhere in its context: "}
          <Ties of={pointers} goes={goes} />
        </p>
      )}
      {left.length > 0 && (
        <button type="button" className="text-accent text-[12px]" onClick={() => setAll(true)}>
          Show {left.length} more entries
        </button>
      )}
    </div>
  );
}

const Entry = ({ of, goes }: { of: Part; goes: Goes }) => (
  <div className="flex gap-2 rounded">
    <span className="text-soft w-9 shrink-0 text-[12px] tabular-nums">
      <Goto is={idOf(of)} goes={goes} />
    </span>
    <div className="min-w-0 flex-1">
      <p className="break-words whitespace-pre-wrap">{of.holds.join("")}</p>
      <Labels of={of} goes={goes}>
        {[said(of, "kind"), said(of, "learned_at")].map((one) => one !== undefined && <span key={one}>{one}</span>)}
      </Labels>
    </div>
  </div>
);

/** The rest of what is said of an element: each by its name, and those that name others as ways to them. */
function Labels({ of, goes, children }: { of: Part; goes: Goes; children?: ReactNode }) {
  const rest = of.attributes.filter(([name]) => !HEADED.includes(name));
  return (
    <div className="text-soft flex flex-wrap gap-x-3 text-[12px] empty:hidden">
      {children}
      {rest.map(([name, value]) => (
        <span key={name} className="min-w-0 break-words">
          {words(name)} {HANDLES.test(value) ? <Ties of={value.split(/, ?/)} goes={goes} /> : value}
        </span>
      ))}
    </div>
  );
}

function Ties({ of, goes }: { of: string[]; goes: Goes }) {
  const [all, setAll] = useState(false);
  const shown = all || of.length <= TIES + 1 ? of : of.slice(0, TIES);
  return (
    <>
      {shown.map((one) => (
        <span key={one} className="mr-1">
          <Goto is={one} goes={goes} />
        </span>
      ))}
      {shown.length < of.length && (
        <button type="button" className="hover:text-accent" onClick={() => setAll(true)}>
          and {of.length - shown.length} more
        </button>
      )}
    </>
  );
}
