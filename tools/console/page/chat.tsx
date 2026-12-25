/** The chat: what was said, with what the speaker and the thinker said to each other beside it where asked for. */

import { Forward, Reply, SendHorizontal, ThumbsUp, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Chat, Message } from "../types.ts";
import {
  Button,
  clock,
  Drawer,
  Empty,
  Fold,
  FromNewest,
  Markdown,
  Sent,
  Shown,
  Time,
  useKept,
  YOUR_NAME,
} from "./bits.tsx";
import { act, go, queries, useChat, useOf, usePlace } from "./data.ts";

const isPart = (from: string): boolean => from === "speaker" || from === "thinker";

/** Who a message of the chat is from, as everyone there knows them: this harness by its name, where it has one. */
const called = (message: Pick<Message, "from" | "in">, { shared }: Chat): string =>
  shared !== null && message.in !== "internal_chat" && isPart(message.from) ? shared.name : message.from;

/** A message brought into sight, and lit for a moment. */
function showMessage(id: string | undefined): void {
  const element = document.getElementById(id ?? "");
  element?.scrollIntoView({ block: "center" });
  element?.animate([{ backgroundColor: "color-mix(in srgb, var(--color-accent) 25%, transparent)" }, {}], 1600);
}

/** The same from another tab: the chat it is in opened first, and waited for. */
export function openMessage(message: Message): void {
  go({ tab: message.in === "internal_chat" ? "internal" : "chat" });
  const until = Date.now() + 3000;
  const look = (): void => {
    if (document.getElementById(message.id) !== null) {
      showMessage(message.id);
    } else if (Date.now() < until) {
      setTimeout(look, 50);
    }
  };
  look();
}

/** The message another replies to, its start in a line; pressed, it is shown. */
function Quoted({ message, show }: { message: Message; show: (id: string) => void }) {
  const { chat } = useChat();
  return (
    <button
      type="button"
      title="Show that message"
      className="border-accent/50 text-soft hover:text-ink mb-1 block w-full truncate border-l-2 pl-2 text-left text-[12px]"
      onClick={() => show(message.id)}
    >
      <span className="font-medium">{called(message, chat)}</span> {message.text}
    </button>
  );
}

/** A thumbs up, with the message it is on; pressed, that message is shown. */
export function Acknowledged({ message, messages }: { message: Message; messages: Message[] }) {
  const on = messages.find((one) => one.id === message.to);
  return (
    <button
      type="button"
      className="text-soft hover:text-accent inline-flex max-w-full items-center gap-1.5 text-left text-[12px]"
      title={on?.text}
      onClick={() => showMessage(on?.id)}
    >
      <ThumbsUp size={12} className="shrink-0" />
      <span className="truncate">
        {message.from} acknowledged {on === undefined ? message.toCid : `“${on.text ?? ""}”`}
      </span>
    </button>
  );
}

/** What a message says: what it passes on or replies to, what it shares, and its words. */
export function Words({ message, messages, show }: Pick<SaidGiven, "message" | "messages" | "show">) {
  const { chat } = useChat();
  const { text = "", to, passedOn, shared } = message;
  const about = to === undefined ? undefined : messages.find((one) => one.id === to);
  return (
    <>
      {passedOn !== undefined && (
        <button
          type="button"
          title="Show it in the chat"
          className="text-accent mb-1 flex items-center gap-1.5 text-left text-[12px] hover:underline"
          onClick={() => show(passedOn.id)}
        >
          <Forward size={13} className="shrink-0" />
          From the chat: {passedOn.from}, {clock(passedOn.at, chat.zone)}
        </button>
      )}
      {about !== undefined && <Quoted message={about} show={show} />}
      {shared?.things.map((one) => (
        <Fold key={one.cid} head={`${one.part.kind}: ${one.part.note}`}>
          <Sent text={one.text} />
        </Fold>
      ))}
      <Markdown text={text} />
    </>
  );
}

type SaidGiven = {
  message: Message;
  messages: Message[];
  /** brings a message into sight, in whichever of the two chats it is */
  show: (id: string) => void;
  onReply?: ((to: Message) => void) | undefined;
};
/** `messages`: all there were by the moment shown, which a message may point at or be given a thumbs up by. */
function Said({ message, messages, show, onReply }: SaidGiven) {
  const { chat } = useChat();
  const { id, from, at, kind, text = "", in: where, passedOn, shared } = message;
  const inner = where === "internal_chat";
  const another = !inner && (chat.shared?.with.some((one) => one.name === from) ?? false);
  const harness = isPart(from) || another;
  const right = inner ? from === "speaker" : !harness;
  const waiting = !isPart(from) && message.cid === undefined;
  const thumbs = messages.filter((one) => one.kind === "acknowledged" && one.to === (passedOn?.id ?? id));
  if (kind === "rested") {
    return (
      <div className="text-soft flex items-baseline gap-2 text-[12px]">
        <span className="min-w-0">the thinker stopped{text !== "" && `: ${text}`}</span>
        <Time at={at} />
      </div>
    );
  }
  const look = inner
    ? "bg-well"
    : another
      ? "bg-ok/10 border border-ok/30"
      : right
        ? "bg-accent/12"
        : "bg-card border border-line";
  return (
    <div id={id} className={`flex flex-col ${right ? "items-end" : "items-start"}`}>
      <div className="text-soft flex gap-2 text-[12px]">
        <span>
          {called(message, chat)}
          {passedOn !== undefined && " forwarded"}
          {shared !== undefined && " shared"}
        </span>
        <Time at={at} />
        {waiting && <span>not taken yet</span>}
      </div>
      <div
        className={`group relative max-w-[min(72ch,92%)] rounded-xl px-3 py-2 text-[14px] leading-[22px] ${passedOn === undefined ? look : "bg-card border-line border-l-accent border border-l-4"}`}
      >
        {onReply !== undefined && !waiting && (
          <button
            type="button"
            aria-label="Reply"
            title="Reply"
            className={`bg-card border-line text-soft hover:text-accent absolute top-1 rounded-full border p-1.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 ${right ? "-left-9" : "-right-9"}`}
            onClick={() => onReply(message)}
          >
            <Reply size={13} />
          </button>
        )}
        <Words message={message} messages={messages} show={show} />
      </div>
      {thumbs.length > 0 && (
        <div className={`-mt-1.5 flex gap-1 ${right ? "mr-2" : "ml-2"}`}>
          {thumbs.map((one) => (
            <span
              key={one.id}
              className="bg-card border-line inline-flex items-center gap-1 rounded-full border px-2 text-[12px]"
              title={`${called(one, chat)} gave this a thumbs up, ${clock(one.at, chat.zone)}`}
            >
              <ThumbsUp size={12} className="text-accent" /> {called(one, chat)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

type TalkGiven = {
  of: Message[];
  all: Message[];
  empty: string;
  show: (id: string) => void;
  onReply?: (to: Message) => void;
};
/** One of the two chats, read from its newest. */
function Talk({ of, all, empty, show, onReply }: TalkGiven) {
  const { chat } = useChat();
  return of.length === 0 ? (
    <Empty>{empty}</Empty>
  ) : (
    <FromNewest>
      <div className="mx-auto max-w-3xl space-y-3 px-4">
        {of.map((one, n) => {
          const day = clock(one.at, chat.zone, "day");
          const before = of[n - 1];
          return (
            <div key={one.id}>
              {(before === undefined || clock(before.at, chat.zone, "day") !== day) && (
                <div className="text-soft py-2 text-center text-[12px]">{day}</div>
              )}
              <Said message={one} messages={all} show={show} onReply={onReply} />
            </div>
          );
        })}
      </div>
    </FromNewest>
  );
}

/** The person's chat and the speaker and the thinker's own (`first`: which of them this tab is of), the other beside it. */
export function ChatTab({ first }: { first: "chat" | "internal" }) {
  const { at } = usePlace();
  const { chat } = useChat();
  const messages = useOf<Message[]>("messages");
  const [kept, setBeside] = useKept(first === "chat" ? "beside" : "beside internal", "yes");
  const beside = kept === "yes" && chat.internal;
  /** the id of the message being replied to */
  const [replying, setReplying] = useState<string | null>(null);
  const show = (id: string): void => {
    if (document.getElementById(id) === null) {
      setBeside("yes");
    }
    setTimeout(() => showMessage(id));
  };
  const toggle = (what: string) =>
    chat.internal && (
      <button
        type="button"
        className="text-soft hover:text-ink text-[12px]"
        onClick={() => setBeside(beside ? "no" : "yes")}
      >
        {what}
      </button>
    );
  return (
    <Shown of={messages}>
      {(all) => {
        const shown = all.filter((one) => at === null || one.at <= at);
        // (a thumbs up stands on its message)
        const said = shown.filter((one) => one.kind !== "acknowledged");
        const persons = said.filter((one) => one.in !== "internal_chat");
        const sides = {
          chat: {
            name: "The chat",
            talk: (
              <>
                <div className="min-h-0 flex-1">
                  <Talk
                    {...{ of: persons, all: shown, show, empty: "Nothing has been said yet." }}
                    onReply={(to) => setReplying(to.id)}
                  />
                </div>
                <Composer to={persons.find((one) => one.id === replying) ?? null} stop={() => setReplying(null)} />
              </>
            ),
          },
          internal: {
            name: "The thinker and the speaker",
            talk: (
              <div className="min-h-0 flex-1">
                <Talk
                  of={said.filter((one) => one.in === "internal_chat")}
                  {...{ all: shown, show, empty: "They have not said anything to each other yet." }}
                />
              </div>
            ),
          },
        };
        const other = sides[first === "chat" ? "internal" : "chat"];
        return (
          <div className="flex h-full">
            <section className="flex min-w-0 flex-1 flex-col">
              {!beside && (
                <div className="self-end px-4 py-1.5">
                  {toggle(first === "chat" ? "Show the internal chat" : "Show the chat")}
                </div>
              )}
              {sides[first].talk}
            </section>
            {beside && (
              <Drawer name="beside" at="right" first="50%" most="75%">
                <header className="border-line flex items-baseline justify-between border-b px-4 py-1.5">
                  <h2 className="font-medium">{other.name}</h2>
                  {toggle("Hide")}
                </header>
                {other.talk}
              </Drawer>
            )}
          </div>
        );
      }}
    </Shown>
  );
}

/** Where a message is written. What is typed is kept, a chat each, until it is sent. `to`: the message it replies to. */
function Composer({ to, stop }: { to: Message | null; stop: () => void }) {
  const { chat } = useChat();
  const [name, setName] = useKept("name", YOUR_NAME);
  const [text, setText] = useState("");
  const [fault, setFault] = useState("");
  const draft = `draft ${chat.id}`;
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (to !== null) {
      box.current?.focus();
    }
  }, [to]);
  useEffect(() => setText(localStorage.getItem(draft) ?? ""), [draft]);
  const type = (typed: string): void => {
    localStorage.setItem(draft, typed);
    setText(typed);
  };
  const send = async (): Promise<void> => {
    try {
      await act("send", chat.id, { from: name, text, to: to?.id ?? null });
      type("");
      stop();
      setFault("");
      await queries.invalidateQueries({ queryKey: ["version", chat.id] });
    } catch (error) {
      setFault(String(error instanceof Error ? error.message : error));
    }
  };
  return (
    <form
      className="border-line mx-auto w-full max-w-3xl space-y-1 px-4 pb-4"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      {fault !== "" && <p className="text-bad">{fault}</p>}
      <div className="bg-card border-line focus-within:border-accent rounded-xl border p-2">
        {to !== null && (
          <div className="flex items-start gap-2 px-1">
            <div className="min-w-0 flex-1">
              <Quoted message={to} show={showMessage} />
            </div>
            <button type="button" aria-label="Do not reply to it" title="Do not reply to it" onClick={stop}>
              <X size={14} className="text-soft hover:text-ink" />
            </button>
          </div>
        )}
        <textarea
          ref={box}
          aria-label="Message"
          className="field-sizing-content max-h-60 min-h-11 w-full resize-none bg-transparent px-1 text-[14px] leading-[22px] outline-none"
          placeholder={
            chat.state === "going" ? "Write a message" : "Write a message: it is read once the chat is carried on"
          }
          value={text}
          onChange={(event) => type(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              stop();
            }
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <div className="flex items-center justify-between">
          <input
            aria-label="Your name"
            className="text-soft w-40 bg-transparent px-1 text-[12px]"
            placeholder="Your name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Button main type="submit" disabled={text.trim() === "" || name.trim() === ""} aria-label="Send">
            <SendHorizontal size={14} /> Send
          </Button>
        </div>
      </div>
    </form>
  );
}
