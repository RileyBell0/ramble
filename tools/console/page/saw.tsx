/** What a step had in front of it: all that its model was sent, in order, and how much of each kind there was. */

import { ChevronRight } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { BIG_VIEW, broughtBy, type Kind, type Piece, partsOf, RECALLED, sharesOf } from "../sent-parts.ts";
import type { Call, Look, Shares } from "../types.ts";
import { clock, count } from "./bits.tsx";
import { go, useChat, useOf } from "./data.ts";
import { Memories } from "./memories.tsx";
import { Summed } from "./summed.tsx";
import { Written } from "./yaml.tsx";

/** Each kind, in the order the bar has them, by what it is called. Its colour is in `style.css`. */
const NAMES: Record<Kind, string> = {
  tools: "tools",
  instructions: "instructions",
  memory: "memory",
  sources: "sources",
  recent: "recent history",
  work: "the work",
  results: "results",
  arrived: "messages",
  asked: "what it was asked",
};
const ORDER = Object.keys(NAMES) as Kind[]; // cast: its own keys
const colour = (kind: string): string => `var(--saw-${kind})`;

/** About how many tokens: its share, by characters, of all the call was sent. */
export const tokensOf = (size: number, all: number, tokens: number): number => Math.round((size / all) * tokens);

function Bar({ shares, tokens, slim = false }: { shares: Shares; tokens: number; slim?: boolean }) {
  const all = shares.reduce((sum, one) => sum + one.size, 0);
  const inOrder = ORDER.flatMap((kind) => shares.find((one) => one.kind === kind) ?? []);
  const said = (one: Shares[number]): string =>
    `${NAMES[one.kind as Kind]} ${count(tokensOf(one.size, all, tokens))}, ${Math.round((100 * one.size) / all)}%`; // cast: as `sharesOf` gave it
  return (
    <span className={slim ? "inline-block w-28 align-middle" : "block"}>
      <span
        className={`flex gap-px overflow-hidden rounded-sm ${slim ? "h-1.5" : "h-3"}`}
        title={inOrder.map(said).join("\n")}
      >
        {inOrder.map((one) => (
          <span key={one.kind} style={{ flexGrow: one.size, background: colour(one.kind) }} />
        ))}
      </span>
      {!slim && (
        <span className="text-soft mt-1 flex flex-wrap gap-x-3 text-[12px] tabular-nums">
          {inOrder
            .filter((one) => one.size / all >= 0.005)
            .map((one) => (
              <span key={one.kind} className="inline-flex items-center gap-1">
                <span className="size-2 rounded-xs" style={{ background: colour(one.kind) }} />
                {said(one)}
              </span>
            ))}
        </span>
      )}
    </span>
  );
}

/** A call's bar, which opens it. (What it was sent never changes, so it is read once.) */
export function Saw({ call, slim = false }: { call: Call; slim?: boolean }) {
  const { data = [] } = useOf<Shares>("shares", { id: call.id }, call.ended ?? "asking");
  return data.length === 0 ? null : (
    <button type="button" className={slim ? "" : "block w-full text-left"} onClick={() => go({ call: call.id })}>
      <Bar shares={data} tokens={call.tokens_in ?? 0} slim={slim} />
    </button>
  );
}

/** What each time memory was brought to the thinker is called here: the look that had just ended when it was drawn. */
function useBrought(pieces: Piece[], call: Call): (string | null)[] {
  const { chat } = useChat();
  const looks = useOf<Look[]>("looks").data;
  return useMemo(
    () => broughtBy(pieces, looks ?? [], call.began, (at) => clock(at, chat.zone)),
    [pieces, looks, call.began, chat.zone],
  );
}

/** A part of what was sent, a line that opens to its text. */
export function Row({
  piece,
  tokens,
  call,
  brought = null,
}: {
  piece: Piece;
  tokens: number;
  call: number;
  brought?: string | null;
}) {
  const [open, set] = useState(false);
  const isMemory = piece.kind === "memory" || piece.kind === "recent";
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        className="hover:bg-well flex w-full items-center gap-2 rounded px-1 py-0.5 text-left"
        onClick={() => set(!open)}
      >
        <ChevronRight size={12} className={`text-soft shrink-0 ${open ? "rotate-90" : ""}`} />
        <span
          className="size-2 shrink-0 rounded-xs"
          style={
            (brought !== null && brought !== BIG_VIEW) || piece.name === RECALLED
              ? { boxShadow: `inset 0 0 0 1.5px ${colour(piece.kind)}` }
              : { background: colour(piece.kind) }
          }
          title={NAMES[piece.kind]}
        />
        <span className="shrink-0">{brought ?? piece.name}</span>
        <span className="text-soft min-w-0 flex-1 truncate font-mono text-[12px]">
          {isMemory
            ? piece.text
                .slice(0, 2000)
                .replace(/<[^>]*>\s*/g, " ")
                .trim()
                .slice(0, 200)
            : piece.text.slice(0, 200)}
        </span>
        <span className="text-soft shrink-0 text-[12px] tabular-nums">{count(tokens)}</span>
      </button>
      {open && (
        <div className="mt-1 mb-2 ml-5">
          <Summed is={brought ?? piece.name} text={piece.text} />
          {isMemory ? <Memories xml={piece.text} call={call} /> : <Written text={piece.text} lines={60} />}
        </div>
      )}
    </li>
  );
}

/** All that a call was sent, as its model read it: how much of each kind, then (after `children`) each part a line,
 * which opens to its text. */
export function WhatItSaw({
  call,
  sent,
  tokens,
  children,
}: {
  call: Call;
  sent: unknown;
  tokens: number;
  children: ReactNode;
}) {
  const pieces = useMemo(() => partsOf(sent), [sent]);
  const all = pieces.reduce((sum, one) => sum + one.text.length, 0);
  const brought = useBrought(pieces, call);
  return (
    <div className="space-y-2">
      <Bar shares={sharesOf(pieces)} tokens={tokens} />
      {children}
      <h3 className="font-semibold">What it saw, in order</h3>
      <ol>
        {pieces.map((one, n) => (
          <Row
            key={n}
            call={call.id}
            brought={brought[n] ?? null}
            piece={one}
            tokens={tokensOf(one.text.length, all, tokens)}
          />
        ))}
      </ol>
    </div>
  );
}
