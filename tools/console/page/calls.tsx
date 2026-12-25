/** Every model call: what each part spent and how long it waited, and any one exactly as it went. */

import { useState } from "react";
import { TableVirtuoso } from "react-virtuoso";
import { fields, piecesOf } from "../sent-parts.ts";
import type { Call, Spent } from "../types.ts";
import { Choice, count, Fold, money, named, Shown, span, Time } from "./bits.tsx";
import { CutUp } from "./cut-up.tsx";
import { go, useOf, usePlace } from "./data.ts";
import { WhatItSaw } from "./saw.tsx";
import { Value, Written } from "./yaml.tsx";

const cell = "px-3 py-1 text-left whitespace-nowrap tabular-nums";

export function CallsTab() {
  const { at } = usePlace();
  const [part, setPart] = useState("");
  const [how, setHow] = useState("");
  const [before, setBefore] = useState(1e12);
  const spent = useOf<Spent[]>("spent", { at });
  const calls = useOf<Call[]>("calls", { part, how, before, at });
  return (
    <div className="grid h-full grid-rows-[auto_auto_1fr]">
      <div className="max-h-72 overflow-auto">
        <Shown of={spent}>
          {(rows) => (
            <table>
              <thead className="text-soft text-[12px]">
                <tr>
                  {[
                    "Part",
                    "Calls",
                    "Failed",
                    "OpenRouter",
                    "Claude",
                    "Average time",
                    "Tokens in",
                    "From cache",
                    "Tokens out",
                  ].map((one) => (
                    <th key={one} className={`${cell} font-normal`}>
                      {one}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((one) => (
                  <tr key={one.part} className="hover:bg-well">
                    <td className={cell}>
                      <button
                        type="button"
                        className="hover:text-accent"
                        onClick={() => setPart(part === one.part ? "" : one.part)}
                      >
                        {one.part}
                      </button>
                    </td>
                    <td className={cell}>{one.calls}</td>
                    <td className={`${cell} ${one.failed > 0 ? "text-bad" : "text-soft"}`}>{one.failed}</td>
                    <td className={cell}>{money(one.usd)}</td>
                    <td className={`${cell} text-soft`}>{money(one.claudeUsd)}</td>
                    <td className={cell}>{span(one.seconds / Math.max(1, one.calls))}</td>
                    <td className={cell}>{count(one.tokens_in)}</td>
                    <td className={cell}>
                      {count(one.cache_read)}{" "}
                      <span className="text-soft">
                        {one.tokens_in > 0 && `${Math.round((100 * one.cache_read) / one.tokens_in)}%`}
                      </span>
                    </td>
                    <td className={cell}>{count(one.tokens_out)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Shown>
      </div>
      <div className="border-line flex items-center gap-2 border-y px-3 py-1.5">
        <Choice
          label="Part"
          className="w-48!"
          value={part}
          set={setPart}
          none="Every part"
          of={named((spent.data ?? []).map((one) => one.part))}
        />
        <Choice
          label="How it ended"
          className="w-48!"
          value={how}
          set={setHow}
          none="However it ended"
          of={named(["answered", "failed", "refused", "left"])}
        />
        <span className="flex-1" />
        {before < 1e12 && (
          <button type="button" className="text-accent" onClick={() => setBefore(1e12)}>
            Newest
          </button>
        )}
        {(calls.data?.length ?? 0) === 200 && (
          <button type="button" className="text-accent" onClick={() => setBefore(calls.data?.at(-1)?.id ?? 1e12)}>
            Earlier
          </button>
        )}
      </div>
      <Shown of={calls}>
        {(rows) => (
          <TableVirtuoso
            data={rows}
            itemContent={(_, one) => (
              <>
                <td className={cell}>
                  <button type="button" className="text-accent" onClick={() => go({ call: one.id })}>
                    {one.id}
                  </button>
                </td>
                <td className={cell}>
                  <Time at={one.began} />
                </td>
                <td className={cell}>{one.part}</td>
                <td className={`${cell} text-soft`}>{one.model}</td>
                <td className={cell}>{one.ended === null ? "asking" : span(one.ended - one.began)}</td>
                <td className={cell}>{count(one.tokens_in ?? 0)} in</td>
                <td className={cell}>{count(one.tokens_out ?? 0)} out</td>
                <td className={cell}>{one.usd === null ? "" : money(one.usd)}</td>
                <td className={`${cell} text-bad max-w-96 truncate`} title={one.error ?? ""}>
                  {one.error}
                </td>
              </>
            )}
          />
        )}
      </Shown>
    </div>
  );
}

// -- one call --------------------------------------------------------------------------------------------------------

/** What a model answered, in either provider's form. */
const Answered = ({ message }: { message: unknown }) => (
  <div className="border-line space-y-1 rounded-lg border p-2.5">
    {piecesOf(message).map((one, n) => (
      <div key={n}>
        <div className="text-soft text-[12px]">{one.name}</div>
        <Written text={one.text} lines={8} />
      </div>
    ))}
  </div>
);

export function CallWhole({ id }: { id: number }) {
  const got = useOf<{ call: Call; sent: unknown; answer: unknown }>("call", { id });
  return (
    <Shown of={got}>
      {({ call, sent, answer }) => {
        const { messages: _, tools: __, system: ___, ...rest } = fields(sent);
        const { choices, content, ...about } = fields(answer);
        const said = Array.isArray(choices) ? fields(fields(choices[0]).message) : { content };
        return (
          <div className="space-y-3">
            <p className="text-soft tabular-nums">
              {call.model} {call.host !== null && `on ${call.host}`} · <Time at={call.began} /> ·{" "}
              {call.ended === null ? "asking" : span(call.ended - call.began)} · {count(call.tokens_in ?? 0)} in,{" "}
              {count(call.cache_read ?? 0)} from cache, {count(call.tokens_out ?? 0)} out
              {call.reasoning !== null && ` (${count(call.reasoning)} reasoning)`} ·{" "}
              {call.usd === null ? "cost not known" : money(call.usd)}
            </p>
            {call.error !== null && <p className="text-bad">{call.error}</p>}
            {sent === null ? (
              <p className="text-soft">Its text was not kept: only calls to language models are.</p>
            ) : (
              <>
                <WhatItSaw call={call} sent={sent} tokens={call.tokens_in ?? 0}>
                  {call.part === "thinker" && <CutUp call={call.id} />}
                  <h3 className="font-semibold">What came back</h3>
                  <Answered message={said} />
                  <Fold head="The rest of the answer">
                    <Value of={about} />
                  </Fold>
                </WhatItSaw>
                <Fold head="Its settings">
                  <Value of={rest} />
                </Fold>
              </>
            )}
          </div>
        );
      }}
    </Shown>
  );
}
