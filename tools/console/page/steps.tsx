/** What a part did, a card for each thing: how the thinker, the speaker, learning and the dreamer are all read. */

import { ChevronRight } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import type { Call, Details, Doing, Happened, LogPage, Message } from "../types.ts";
import {
  Button,
  Chip,
  cap,
  count,
  Empty,
  Fold,
  FromNewest,
  Handle,
  isWait,
  Markdown,
  MemoryChip,
  money,
  Sent,
  Shown,
  span,
  Time,
} from "./bits.tsx";
import { Acknowledged, openMessage, Words } from "./chat.tsx";
import { go, useNumbered, useOf, usePlace, useTitles } from "./data.ts";
import { Saw } from "./saw.tsx";
import { StartToEnd } from "./start-to-end.tsx";
import { Value } from "./yaml.tsx";

/** A thing done, with what it was made of. */
type Node = Doing & { parts: Node[]; calls: Call[]; happened: Happened[] };
type Item = { is: "step"; at: number; node: Node } | { is: "word"; at: number; word: Happened };

function treeOf({ doing, happened, calls }: LogPage): Item[] {
  const nodes = new Map(doing.map((one) => [one.id, { ...one, parts: [], calls: [], happened: [] } as Node])); // cast: filled in below
  const roots: Item[] = [];
  for (const node of nodes.values()) {
    const over = nodes.get(node.within ?? 0);
    if (over === undefined) {
      roots.push({ is: "step", at: node.began, node });
    } else {
      over.parts.push(node);
    }
  }
  for (const call of calls) {
    nodes.get(call.within ?? 0)?.calls.push(call);
  }
  for (const word of happened) {
    const over = nodes.get(word.within ?? 0);
    if (over === undefined) {
      roots.push({ is: "word", at: word.at, word });
    } else {
      over.happened.push(word);
    }
  }
  return roots.toSorted((a, b) => a.at - b.at);
}

// -- reading details, which are whatever the part said of itself -----------------------------------------------------

const list = (value: unknown): Details[] => (Array.isArray(value) ? (value as Details[]) : []); // cast: the log's own lists are of objects
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
const text = (value: unknown): string => (value === null || value === undefined ? "" : String(value));
const fields = (value: unknown): Details =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Details) : {}; // cast: an object, checked

/** What a call was, in a line: its first text, which is what it is about in every tool. */
const inBrief = (args: unknown): string => {
  const said = Object.values(fields(args)).find((one) => typeof one === "string" && one !== "");
  return text(said).split("\n")[0]?.slice(0, 140) ?? "";
};

function Thoughts({ said }: { said: string }) {
  return said.trim() === "" ? null : (
    <div className="border-line text-soft border-l-2 pl-2">
      <Sent text={said} lines={4} look="whitespace-pre-wrap break-words" />
    </div>
  );
}

/** The memories something brought, the best first, each saying how it was come by. */
function Came({ came }: { came: Details[] }) {
  const titleOf = useTitles();
  const [all, setAll] = useState(false);
  return came.length === 0 ? (
    <span className="text-soft">It brought nothing.</span>
  ) : (
    <div className="flex flex-wrap items-center gap-1">
      {came.slice(0, all ? undefined : 12).map((one) => {
        const id = text(one.memory);
        return (
          <span
            key={id}
            title={`${text(one.how)}, shown as its ${text(one.level)}, score ${Number(one.score).toFixed(2)}`}
          >
            <MemoryChip id={id} title={titleOf(id)} />
          </span>
        );
      })}
      {came.length > 12 && (
        <button type="button" className="text-accent text-[12px]" onClick={() => setAll(!all)}>
          {all ? "fewer" : `and ${came.length - 12} more`}
        </button>
      )}
    </div>
  );
}

/** What filing kept of a region. */
const Entries = ({ entries }: { entries: Details[] }) => (
  <ul className="space-y-1">
    {entries.map((one) => (
      <li key={text(one.handle)} className="flex gap-2">
        <span className="text-soft w-7 shrink-0 text-[12px]">{text(one.handle)}</span>
        <span>
          {text(one.words)}{" "}
          {list(one.about).map((about) => (
            <Chip key={text(about.name)}>{text(about.name)}</Chip>
          ))}
        </span>
      </li>
    ))}
  </ul>
);

/** Numbers a step was shown things by, each a way to what it stands for. */
function Numbers({ step, of }: { step: number; of: string[] }) {
  const numbers = useNumbered({ step });
  return of.map((one, n) => (
    <span key={one}>
      {n > 0 && ", "}
      <Handle is={one} numbers={numbers} />
    </span>
  ));
}

/** What each kind of thing shows of itself, by what the log calls it. Any other shows its details as they are. */
const BODIES: Record<string, (details: Details, node: Node) => ReactNode> = {
  thinking: ({ reply }) =>
    list(reply).map((block, at) =>
      block.kind === "reasoning" ? (
        <Thoughts key={at} said={text(block.text)} />
      ) : block.kind === "text" ? (
        <Markdown key={at} text={text(block.text)} />
      ) : null,
    ),
  speaking: ({ reply }) => (
    <>
      <Thoughts said={text(fields(reply).reasoning)} />
      <Markdown text={text(fields(reply).text)} />
    </>
  ),
  "running a call": ({ tool, arguments: args, result }, node) =>
    MESSAGING.includes(text(tool)) ? (
      <Messaging node={node} />
    ) : (
      <>
        <Fold head="What it asked">
          <Value of={args} />
        </Fold>
        {text(fields(result).text) !== "" && (
          <div className="bg-well rounded-md p-2">
            <Sent text={text(fields(result).text)} lines={6} />
          </div>
        )}
      </>
    ),
  "making a cut": ({ blocks, doing }) => {
    const [before, after] = Array.isArray(blocks) ? blocks.map(Number) : [];
    const same = before === after ? "Nothing old enough could leave." : "";
    return (
      <p>
        {same || `The oldest work left its context (up to block ${after}).`}
        {text(doing) !== "" && <span className="text-soft"> Working on: {text(doing)}</span>}
      </p>
    );
  },
  "adding a view": ({ doing }) => <p className="text-soft">Working on: {text(doing)}</p>,
  "choosing what leaves": ({ of, leaving }) => (
    <>
      {/* (`leaving` is how many blocks, counted from the first region's start) */}
      <p>
        {Number(leaving) > 0
          ? `The work up to block ${Number(list(of)[0]?.from) + Number(leaving)} may leave.`
          : "Nothing may leave yet."}
      </p>
      <Fold head={`The regions it chose among (${list(of).length})`}>
        {list(of).map((one) => (
          <p key={text(one.number)}>
            Region {text(one.number)}: blocks {text(one.from)} to {text(one.to)}
          </p>
        ))}
      </Fold>
    </>
  ),
  "choosing a view": ({ came }) => <Came came={list(came)} />,
  "a small look": ({ came }) => <Came came={list(came)} />,
  "looking for a cue": ({ cues, came }) => (
    <>
      <p>{texts(cues).join("; ")}</p>
      <Came came={list(came)} />
    </>
  ),
  "asking what it is doing": ({ said }) => <p>{text(said)}</p>,
  "learning a region": ({ memory }) => {
    const id = text(memory);
    return <Chip onClick={() => go({ tab: "memory", memory: id })}>Open what was learned</Chip>;
  },
  jotting: ({ jotted }) => <Sent text={text(jotted)} lines={8} />,
  filing: ({ filed }) => {
    const { entries, offshoots, left } = fields(filed);
    return (
      <>
        <Entries entries={list(entries)} />
        {list(offshoots).length > 0 && (
          <Fold head={`Offshoots (${list(offshoots).length})`}>
            <Value of={offshoots} />
          </Fold>
        )}
        {texts(left).length > 0 && (
          <Fold head={`Not filed (${texts(left).length})`}>
            <Sent text={texts(left).join("\n")} />
          </Fold>
        )}
      </>
    );
  },
  linking: ({ linked }, { id }) => (
    <Fold head={`${list(linked).length} ties`} open>
      <ul>
        {list(linked).map((one, at) => (
          <li key={at}>
            {text(one.entry)} <span className="text-soft">{text(one.as)}</span>{" "}
            <Numbers step={id} of={[text(one.to)]} />
          </li>
        ))}
      </ul>
    </Fold>
  ),
  reinforcing: ({ reinforced }, { id }) => (
    <ul>
      {list(fields(reinforced).kept).map((one, at) => (
        <li key={at}>
          <Numbers step={id} of={[text(one.handle)]} /> <span className="text-soft">{text(one.rated)}:</span>{" "}
          {text(one.why)}
        </li>
      ))}
      {list(fields(reinforced).groups).map((one, at) => (
        <li key={`group ${at}`}>
          <Numbers step={id} of={texts(one.handles)} /> <span className="text-soft">together:</span> {text(one.how)}
        </li>
      ))}
    </ul>
  ),
  summarising: ({ memories, notMade }) => (
    <>
      <p className="text-soft">{texts(memories).length} memories summarised again</p>
      {Array.isArray(notMade) && notMade.length > 0 && (
        <div className="text-warn">
          Not made: <Value of={notMade} />
        </div>
      )}
    </>
  ),
  "summarising a region for the front": ({ text: said }) => <p>{text(said)}</p>,
  "a first look": ({ look }) => {
    const { source, kept, text: read } = fields(look);
    const { lines, description } = fields(kept);
    return (
      <>
        <p className="text-soft">
          {Object.entries(fields(source))
            .filter(([name]) => name !== "id")
            .map(([, one]) => one)
            .map((one) => (typeof one === "object" ? inBrief(one) : text(one)))
            .join(" ")}
        </p>
        {kept === null && <p>Known already, or empty: not read.</p>}
        {text(fields(description).whatItIs) !== "" && <p>{text(fields(description).whatItIs)}</p>}
        <ul className="list-disc pl-5">
          {list(lines).map((line) => (
            <li key={text(line.key)}>{text(fields(line.fields).text) || inBrief(line.fields)}</li>
          ))}
        </ul>
        <Fold head="What it read">
          <Sent text={text(read)} />
        </Fold>
      </>
    );
  },
  "looking over an area": ({ memories, tokens, answered }) => (
    <p className="text-soft">
      {text(memories)} memories, {count(Number(tokens))} tokens
      {text(fields(answered).prose) !== "" && `; it asked to look further: ${text(fields(answered).prose)}`}
    </p>
  ),
};

/** What a moment inside a thing shows. */
const WORDS: Record<string, (details: Details) => ReactNode> = {
  "the run starts": ({ how, ...rest }) => (
    <Fold head={how === "afresh" ? "The chat starts" : "The chat is carried on"}>
      <Value of={rest} />
    </Fold>
  ),
  "a pause was asked": () => <span className="text-soft">A pause was asked</span>,
  "a call is tried again": ({ why, wait, try: n, of }) => (
    <span className="text-warn">
      Try {text(n)} of {text(of)}, after {span(Number(wait))}: {text(why)}
    </span>
  ),
  "what it did landed": ({ calls, notLanded }) => (
    <>
      {texts(calls).length === 0 ? (
        <span className="text-soft">It changed nothing.</span>
      ) : (
        <Fold head={`What was written as it ended (${texts(calls).length})`}>
          {texts(calls).map((call, at) => {
            const cut = call.indexOf(" ");
            return (
              <Fold key={at} head={<b>{call.slice(0, cut).replaceAll("_", " ")}</b>} open>
                <Value of={parsed(call.slice(cut + 1))} />
              </Fold>
            );
          })}
        </Fold>
      )}
      {texts(notLanded).map((one) => (
        <p key={one} className="text-warn">
          Not done: {one}
        </p>
      ))}
    </>
  ),
  "a region was written": ({ memories, entries, links }) => (
    <span className="text-soft">
      Written: {list(entries).length} entries, {list(links).length} ties, {list(memories).length} new memories
    </span>
  ),
  "a message reached the thinker": ({ message }) => <Arrived message={message as Message} />, // cast: a message, as the run logs it
  "a message reached the speaker": ({ message }) => <Arrived message={message as Message} />, // cast: the same
};
const parsed = (json: string): unknown => {
  try {
    return JSON.parse(json);
  } catch {
    return json;
  }
};
/** A message where a part sent it or it came to it: as the chat shows it. Pressed, what it points at is shown there. */
function Letter({ message }: { message: Message }) {
  const messages = useOf<Message[]>("messages").data ?? [];
  if (message.kind === "acknowledged") {
    return <Acknowledged message={message} messages={messages} />;
  }
  const show = (id: string): void => {
    const found = messages.find((one) => one.id === id);
    if (found !== undefined) {
      openMessage(found);
    }
  };
  return (
    <div className="bg-accent/8 max-w-[72ch] rounded-lg px-3 py-2 text-[14px] leading-[22px]">
      <Words message={message} messages={messages} show={show} />
    </div>
  );
}
const Arrived = ({ message }: { message: Message }) => {
  const plain = text(message.text) === "" && message.shared === undefined && message.kind !== "acknowledged";
  return (
    <div className="space-y-1">
      {message.kind !== "acknowledged" && (
        <div className="text-soft text-[12px]">
          From <b className="text-ink font-medium">{message.from}</b>
          {plain && `: ${message.kind}`}
        </div>
      )}
      {!plain && <Letter message={message} />}
    </div>
  );
};

/** The calls that send or open messages. */
const MESSAGING = ["reply", "discuss", "forward", "share", "acknowledge", "open"];

/** One of them: the messages themselves, and the call as it was made folded away. */
function Messaging({ node }: { node: Node }) {
  const { who, began, details } = node;
  const args = fields(details.arguments);
  const result = text(fields(details.result).text);
  const said = text(args.text);
  const all = useOf<Message[]>("messages").data ?? [];
  const on = all.find((one) => one.cid === args.to);
  // (what it sent is named by its result, or, where that says only that it was sent, found by its words)
  const named = new Set(
    said === "" ? result.match(/\b[CX]\d+\b/g) : [...result.matchAll(/^<message id="(C\d+)"/g)].map(([, cid]) => cid),
  );
  const isNamed = (one: Message): boolean =>
    named.has(one.cid ?? "") || one.shared?.things.some((thing) => named.has(thing.cid)) === true;
  const sent = all.filter((one) => one.kind !== "acknowledged" && isNamed(one));
  const found =
    sent.length > 0 || said === "" ? sent : all.filter((one) => one.from === who && one.text === said).slice(-1);
  // (a forwarded one is named by the message it was, and shown as it was passed on)
  const messages = found.map((one) => all.find((other) => other.passedOn?.id === one.id && who === "speaker") ?? one);
  const thumbs = details.tool === "acknowledge" || args.acknowledge === true;
  const written: Message = { id: "", from: who, at: began, kind: "said", text: said, ...(on && { to: on.id }) };
  return (
    <>
      {thumbs && on !== undefined && (
        <Acknowledged message={{ id: "", from: who, at: began, kind: "acknowledged", to: on.id }} messages={all} />
      )}
      {messages.length > 0
        ? messages.map((one) => <Letter key={one.id} message={one} />)
        : said !== "" && <Letter message={written} />}
      {messages.length === 0 && !thumbs && result !== "" && <Sent text={result} lines={4} />}
      <Fold head="The call as it was made">
        <Value of={{ asked: args, "came back": result }} />
      </Fold>
    </>
  );
}

/** What a thing is called here, where the log's own words would not say it best. */
function nameOf({ what, details }: Node): ReactNode {
  switch (what) {
    case "running a call":
      return (
        <>
          <b>{text(details.tool)}</b>{" "}
          {!MESSAGING.includes(text(details.tool)) && (
            <span className="text-soft font-mono text-[12px]">{inBrief(details.arguments)}</span>
          )}
        </>
      );
    case "learning a region":
      return <b>Region {text(details.region)}</b>;
    case "looking over an area":
      return <b>Area {text(details.area)}</b>;
    default:
      return <b className="font-medium">{cap(what)}</b>;
  }
}

export function CallLine({ call, slim = true }: { call: Call; slim?: boolean }) {
  const bad = call.how === "failed" || call.how === "refused";
  const inside = call.tokens_in ?? 0;
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        className={`hover:text-accent text-[12px] tabular-nums ${bad ? "text-bad" : "text-soft"}`}
        title={call.error ?? `${call.model ?? ""}: exactly what was sent, and what came back`}
        onClick={() => go({ call: call.id })}
      >
        {call.part}
        {call.ended === null ? ", asking" : ` ${span(call.ended - call.began)}`}
        {inside > 0 && `, ${count(inside)} in`}
        {call.usd ? `, ${money(call.usd)}` : ""}
        {bad ? `, ${call.how}` : ""}
      </button>
      {slim && <Saw call={call} slim />}
    </span>
  );
}

/** The calls a thing made: each, or where there are many, a line for each part's, which opens to them. */
function CallsOf({ calls }: { calls: Call[] }) {
  const each = (some: Call[]) => (
    <div className="flex flex-wrap gap-x-4">
      {some.map((call) => (
        <CallLine key={call.id} call={call} />
      ))}
    </div>
  );
  if (calls.length <= 6) {
    return calls.length === 0 ? null : each(calls);
  }
  return Object.entries(Object.groupBy(calls, (one) => one.part)).map(([part, some = []]) => {
    const usd = some.reduce((sum, one) => sum + (one.usd ?? 0), 0);
    const bad = some.filter((one) => one.how === "failed" || one.how === "refused").length;
    return (
      <Fold
        key={part}
        head={`${some.length} ${part} calls${usd > 0 ? `, ${money(usd)}` : ""}${bad > 0 ? `, ${bad} failed` : ""}`}
      >
        {each(some)}
      </Fold>
    );
  });
}

/** (word of a message has a line of its own where it arrives, so the thing that sent it does not say it again) */
const isWord = (what: string): boolean => what.startsWith("a message ");

/** What happened at a moment, in its own form where it has one. */
const InStep = ({ word }: { word: Happened }) => (
  <div>
    {WORDS[word.what]?.(word.details) ?? (
      <Fold head={cap(word.what)}>
        <Value of={word.details} />
      </Fold>
    )}
  </div>
);

function InLine({ parts }: { parts: Node[] }) {
  const filing = parts.find((one) => one.what === "filing");
  return (
    <>
      {filing !== undefined && BODIES.filing?.(filing.details, filing)}
      <div className="flex flex-wrap gap-x-4">
        {parts
          .filter((one) => !isWait(one.what) || (one.ended ?? one.began) - one.began >= 0.5)
          .map((one) => (
            <button
              type="button"
              key={one.id}
              className={`hover:text-accent text-[12px] tabular-nums ${one.how === "failed" ? "text-bad" : "text-soft"}`}
              onClick={() => go({ step: one.id })}
            >
              {cap(one.what)} {one.ended === null ? "under way" : span(one.ended - one.began)}
            </button>
          ))}
      </div>
    </>
  );
}

/** Things of many parts: in a list, their parts in a line, each opening whole, and what came of them. */
const LONG = ["learning a region"];

function StepCard({ node, inside = false, whole = false }: { node: Node; inside?: boolean; whole?: boolean }) {
  const { what, began, ended, how, error, details, parts, calls, happened } = node;
  const took = ended === null ? null : ended - began;
  if (isWait(what)) {
    return (
      <>
        {(took ?? 1) >= 0.5 && (
          <div className="text-soft flex items-baseline gap-2 text-[12px]">
            {!inside && <Time at={began} />}
            <span>{cap(what)}</span>
            <span className="tabular-nums">{took === null ? "now" : span(took)}</span>
          </div>
        )}
        {happened.map((word) => (
          <InStep key={word.id} word={word} />
        ))}
      </>
    );
  }
  const body = BODIES[what];
  return (
    <div className={inside ? "border-line border-l-2 pl-3" : "bg-card border-line rounded-lg border px-3 py-2"}>
      <div className="flex flex-wrap items-baseline gap-x-3">
        <span className="min-w-0 flex-1 basis-64 truncate">{nameOf(node)}</span>
        {how !== null && how !== "done" && <span className="text-warn text-[12px]">{how}</span>}
        <span className="text-soft text-[12px] tabular-nums">{took === null ? "under way" : span(took)}</span>
        {!inside && <Time at={began} />}
      </div>
      <div className="mt-1 space-y-1.5">
        {error !== null && <p className="text-bad">{error}</p>}
        {whole && what === "looking over an area" && <StartToEnd calls={calls} open={!inside} />}
        {body !== undefined ? body(details, node) : Object.keys(details).length > 0 && <Value of={details} />}
        {happened
          .filter((word) => !isWord(word.what))
          .map((word) => (
            <InStep key={word.id} word={word} />
          ))}
        {LONG.includes(what) && !whole ? (
          <InLine parts={parts} />
        ) : (
          parts.map((part) => <StepCard key={part.id} node={part} inside whole={whole} />)
        )}
        <CallsOf calls={calls} />
      </div>
    </div>
  );
}

const WordLine = ({ word }: { word: Happened }) => (
  <div className="flex items-baseline gap-2 px-3">
    <Time at={word.at} />
    <div className="min-w-0 flex-1">
      <InStep word={word} />
    </div>
  </div>
);

const itemOf = (item: Item, whole = false): ReactNode =>
  item.is === "step" ? <StepCard node={item.node} whole={whole} /> : <WordLine word={item.word} />;

// -- what is done between a part's own steps -------------------------------------------------------------------------

/** What makes room in a part's context, and the waits: read past, unless opened. */
const BETWEEN = [
  "asking where its thinking divides",
  "choosing what leaves",
  "asking what it is doing",
  "cleaning up its view",
  "making a cut",
  "making room",
  "adding a view",
  "summarising what it let go",
  "its thinking was divided",
  "a new view was asked for",
];
const isBetween = (item: Item): boolean => {
  const { what } = item.is === "step" ? item.node : item.word;
  return isWait(what) || BETWEEN.includes(what);
};

/** The items, with each run of what is done between a part's own steps gathered. (A message that came while it waited is
 * taken out of the wait, and stands on its own.) */
function gathered(items: Item[]): (Item | Item[])[] {
  const apart = items.flatMap((item): Item[] => {
    if (item.is === "word" || !isWait(item.node.what)) {
      return [item];
    }
    const { happened } = item.node;
    const came = happened.filter((word) => isWord(word.what));
    return [
      { ...item, node: { ...item.node, happened: happened.filter((word) => !isWord(word.what)) } },
      ...came.map((word): Item => ({ is: "word", at: word.at, word })),
    ];
  });
  const all: (Item | Item[])[] = [];
  for (const item of apart) {
    const last = all.at(-1);
    if (!isBetween(item)) {
      all.push(item);
    } else if (Array.isArray(last)) {
      last.push(item);
    } else {
      all.push([item]);
    }
  }
  return all;
}

/** The thing under way inside these that says most: the innermost. */
const innermost = (nodes: Node[]): Node | undefined => {
  const open = nodes.findLast((one) => one.ended === null);
  return open === undefined ? undefined : (innermost(open.parts) ?? open);
};

/** What was done between two of a part's steps, as a line across the page; pressed, it opens to all of it. */
function Between({ items }: { items: Item[] }) {
  const [open, set] = useState(false);
  const nodes = items.flatMap((one) => (one.is === "step" ? [one.node] : []));
  const now = innermost(nodes);
  const took = nodes.reduce((sum, one) => sum + ((one.ended ?? Date.now() / 1000) - one.began), 0);
  const cut = nodes.find((one) => ["making a cut", "making room", "adding a view"].includes(one.what));
  const failed = nodes.some((one) => one.how === "failed");
  const [first] = items;
  if (
    first === undefined ||
    (nodes.length > 0 && nodes.every((one) => isWait(one.what)) && now === undefined && took < 0.5)
  ) {
    return null;
  }
  const divided = items.some(
    (one) =>
      (one.is === "word" ? one.word.what : one.node.what) !== "a new view was asked for" &&
      (one.is === "word" || one.node.what === "asking where its thinking divides"),
  );
  const did =
    now !== undefined
      ? `${cap(now.what)}${cut !== undefined && cut !== now ? `, ${cut.what}` : ""}`
      : cut !== undefined
        ? cap(cut.what.replace(/^making/, "made").replace(/^adding/, "added"))
        : nodes.every((one) => isWait(one.what)) && nodes.length > 0
          ? cap(nodes[0]?.what ?? "")
          : divided
            ? "Divided its thinking"
            : cap(nodes.at(-1)?.what ?? "");
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        className={`hover:text-ink flex w-full items-center gap-3 py-0.5 text-[12px] ${now !== undefined && now.what !== "at rest" ? "text-accent" : failed ? "text-warn" : "text-soft"}`}
        onClick={() => set(!open)}
      >
        <span className="border-line flex-1 border-t" />
        <span className="tabular-nums">
          {did}
          {failed && ", with a failure"}
          {nodes.length > 0 && ` · ${span(took)}`}
        </span>
        <ChevronRight size={12} className={open ? "rotate-90" : ""} />
        <span className="border-line flex-1 border-t" />
      </button>
      {open && (
        <div className="space-y-2 py-1">
          {items.map((item) => (
            <div key={keyOf(item)}>{itemOf(item)}</div>
          ))}
        </div>
      )}
    </div>
  );
}
const keyOf = (item: Item): string => (item.is === "step" ? `s${item.node.id}` : `w${item.word.id}`);

/** A part's work in order, its newest at the end; at a moment looked at, up to it. */
export function Work({ who, empty }: { who: string[]; empty: string }) {
  const { at } = usePlace();
  const [limit, setLimit] = useState(60);
  const page = useOf<LogPage>("log", { who: who.join(","), until: at, limit });
  const items = useMemo(() => (page.data === undefined ? [] : treeOf(page.data)), [page.data]);
  // (the first of `who` is the part the place is about, and its own calls go by its name)
  const newest = page.data?.calls.findLast((one) => one.ended !== null && one.part === who[0]);
  return (
    <Shown of={page}>
      {({ more }) =>
        items.length === 0 ? (
          <Empty>{empty}</Empty>
        ) : (
          <div className="flex h-full flex-col">
            {newest !== undefined && (
              <div className="border-line border-b px-4 py-2">
                <div className="mx-auto max-w-4xl space-y-1">
                  <div className="text-soft flex items-baseline gap-2 text-[12px]">
                    <span>What it last had in front of it ({count(newest.tokens_in ?? 0)} tokens)</span>
                    <Time at={newest.began} />
                  </div>
                  <Saw call={newest} />
                </div>
              </div>
            )}
            <div className="min-h-0 flex-1">
              <FromNewest>
                <div className="mx-auto max-w-4xl space-y-2 px-4">
                  {more && (
                    <div className="text-center">
                      <Button disabled={page.isPlaceholderData} onClick={() => setLimit(limit + 100)}>
                        Show earlier
                      </Button>
                    </div>
                  )}
                  {gathered(items).map((item) =>
                    Array.isArray(item) ? (
                      <Between key={item[0] && keyOf(item[0])} items={item} />
                    ) : (
                      <div key={keyOf(item)}>{itemOf(item)}</div>
                    ),
                  )}
                </div>
              </FromNewest>
            </div>
          </div>
        )
      }
    </Shown>
  );
}

/** One thing done, whole. */
export function StepWhole({ id }: { id: number }) {
  const page = useOf<LogPage>("step", { id });
  return (
    <Shown of={page}>
      {(data) => (
        <div className="space-y-2">
          {treeOf(data).map((item) => (
            <div key={item.at}>{itemOf(item, true)}</div>
          ))}
        </div>
      )}
    </Shown>
  );
}
