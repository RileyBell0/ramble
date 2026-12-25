/** A thing done over several calls, read as the one conversation it was: what its model was given, then what it thought,
 * said and did, and what came back, in order. Its newest call holds all of it. */

import { ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { type Did, type Turn, turnsOf } from "../sent-parts.ts";
import type { Call, Numbered } from "../types.ts";
import { count, Fold, Handle, Markdown, money, Sent, Shown, span } from "./bits.tsx";
import { go, useNumbered, useOf } from "./data.ts";
import { Memories } from "./memories.tsx";
import { Row, tokensOf } from "./saw.tsx";
import { Value } from "./yaml.tsx";

export function StartToEnd({ calls, open }: { calls: Call[]; open: boolean }) {
  const answered = calls.filter((one) => one.how === "answered" && one.model !== null);
  const newest = answered.at(-1);
  return newest === undefined ? null : (
    <Fold head={<b className="text-ink font-medium">Start to end: what it saw, thought and did</b>} open={open}>
      <Conversation calls={answered} newest={newest} />
    </Fold>
  );
}

function Conversation({ calls, newest }: { calls: Call[]; newest: Call }) {
  const got = useOf<{ sent: unknown; answer: unknown }>("call", { id: newest.id });
  const numbers = useNumbered({ call: newest.id });
  const turns = useMemo(() => (got.data === undefined ? [] : turnsOf(got.data.sent, got.data.answer)), [got.data]);
  const all = JSON.stringify(got.data?.sent ?? "").length;
  let reply = 0;
  return (
    <Shown of={got}>
      {() => (
        <ol className="space-y-3">
          {turns.map((turn, n) => (
            <li key={n}>
              {turn.is === "given" ? (
                <ol>
                  {turn.pieces.map((piece, at) => (
                    <Row
                      key={at}
                      piece={piece}
                      call={newest.id}
                      tokens={tokensOf(piece.text.length, all, newest.tokens_in ?? 0)}
                    />
                  ))}
                </ol>
              ) : (
                <Reply turn={turn} number={++reply} call={calls[reply - 1]} numbers={numbers} newest={newest.id} />
              )}
            </li>
          ))}
        </ol>
      )}
    </Shown>
  );
}

const isNo = (one: Did): boolean => one.came?.startsWith("Not noted") === true;

type Replied = {
  turn: Turn & { is: "reply" };
  number: number;
  call: Call | undefined;
  numbers: Numbered;
  newest: number;
};
function Reply({ turn: { thought, said, did }, number, call, numbers, newest }: Replied) {
  const refused = did.filter(isNo).length;
  return (
    <div className="border-line space-y-1.5 border-l-2 pl-3">
      <div className="flex items-baseline gap-3">
        <b className="font-medium">Reply {number}</b>
        {refused > 0 && (
          <span className="text-warn text-[12px]">
            {refused} of {did.length} turned down
          </span>
        )}
        <span className="flex-1" />
        {call !== undefined && (
          <button
            type="button"
            className="text-soft hover:text-accent text-[12px] tabular-nums"
            title="This call exactly as it went"
            onClick={() => go({ call: call.id })}
          >
            {span((call.ended ?? call.began) - call.began)}, {count(call.tokens_out ?? 0)} out
            {call.usd === null ? "" : `, ${money(call.usd)}`}
          </button>
        )}
      </div>
      {thought !== "" && (
        <div className="text-soft">
          <Sent text={thought} lines={6} look="whitespace-pre-wrap break-words" />
        </div>
      )}
      {said !== "" && <Markdown text={said} />}
      {did.length > 0 && (
        <ul className="space-y-0.5">
          {did.map((one, n) => (
            <Done key={n} did={one} numbers={numbers} call={newest} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** One call in a line: what it did, to what, and why; opened, the call as it was made and all that came back. */
function Done({ did, numbers, call }: { did: Did; numbers: Numbered; call: number }) {
  const [open, set] = useState(false);
  const { name, args, came } = did;
  const { why, ...rest } = args;
  const values = Object.entries(rest).map(([key, value]) => ({
    key,
    handles: [value].flat().filter((one): one is string => typeof one === "string" && /^[MEN]\d+$/.test(one)),
    words: typeof value === "string" ? value : "",
  }));
  const said = values.filter((one) => one.handles.length === 0 && one.words !== "").map((one) => one.words);
  const shows = came !== null && /<(memory|area|cluster|stretch)[\s>]/.test(came);
  return (
    <li>
      <div className="flex items-baseline gap-2">
        <button type="button" aria-expanded={open} aria-label="Show the call" onClick={() => set(!open)}>
          <ChevronRight size={12} className={`text-soft ${open ? "rotate-90" : ""}`} />
        </button>
        <span className="min-w-0 flex-1">
          <b className={`font-medium ${isNo(did) ? "text-warn" : ""}`}>{name.replaceAll("_", " ")}</b>{" "}
          {values
            .flatMap((one) => one.handles)
            .map((one, n) => (
              <span key={n}>
                <Handle is={one} numbers={numbers} />{" "}
              </span>
            ))}
          <span>{said.join(" · ")}</span>
          {typeof why === "string" && why !== "" && <span className="text-soft block text-[12px]">{why}</span>}
          {(isNo(did) || shows) && (
            <span className={`block text-[12px] ${shows ? "text-soft" : "text-warn"}`}>
              {shows ? `It was shown ${count((came ?? "").length)} characters of memory` : came}
            </span>
          )}
        </span>
      </div>
      {open && (
        <div className="mt-1 mb-2 ml-5 space-y-1">
          <Value of={args} />
          {came === null ? (
            <p className="text-soft">Nothing has come back yet.</p>
          ) : shows ? (
            <Memories xml={`<area>${came}</area>`} call={call} />
          ) : (
            <Sent text={came} />
          )}
        </div>
      )}
    </li>
  );
}
