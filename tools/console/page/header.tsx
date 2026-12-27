/** The chat open, at the top of every place: how it stands, what it is doing now, and what can be done with it. */

import { Ellipsis, Pause, Play, RefreshCw, X } from "lucide-react";
import { DropdownMenu as Menu } from "radix-ui";
import { useEffect, useState } from "react";
import type { Plan, Span } from "../types.ts";
import { Button, clock, Failed, field, Mark, money, Panel, span } from "./bits.tsx";
import { act, FRESH, go, TABS, useChat, useOf, usePlace } from "./data.ts";
import { ShareChat } from "./share.tsx";
import { ChatSettings, Confirm, useDoing } from "./start.tsx";

/** What is under way now, the innermost thing of each, with how long it has been. */
function UnderWay() {
  const { chat } = useChat();
  const open = useOf<Span[]>("under-way", {}, undefined, chat.state === "going").data ?? [];
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  const within = new Set(open.map((one) => one.within));
  const doing = open.filter((one) => !within.has(one.id));
  const working = doing.filter((one) => one.what !== "at rest");
  return (
    <div className="text-soft flex min-h-6 flex-wrap items-center gap-x-4 px-4 text-[12px]">
      {working.length === 0 && <span>{doing.length > 0 ? "At rest, waiting for a message" : "Starting"}</span>}
      {working.map((one) => (
        <button
          type="button"
          key={one.id}
          className="hover:text-accent tabular-nums"
          onClick={() => go({ step: one.id })}
        >
          <b className="text-ink font-medium">{one.who}</b> {one.what}{" "}
          {span(Math.max(0, Math.round(Date.now() / 1000 - one.began)))}
        </button>
      ))}
    </div>
  );
}

export function Header() {
  const { chat } = useChat();
  const { tab, at } = usePlace();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [open, setOpen] = useState<"settings" | "rename" | "share" | "delete" | null>(null);
  const [name, setName] = useState("");
  const { doing, error, run } = useDoing();
  const item = "data-highlighted:bg-well rounded px-2 py-1 outline-none cursor-pointer";
  return (
    <header className="border-line border-b">
      <div className="flex items-center gap-3 px-4 pt-3 pb-1">
        <Mark state={chat.state} />
        <h1 className="min-w-0 truncate text-[15px] font-semibold" title={chat.folder}>
          {chat.name}
        </h1>
        <span className="text-soft whitespace-nowrap">
          {chat.pausing ? "pausing: what is under way finishes first" : chat.state} ·{" "}
          {chat.standIn ? (
            "stand-in models"
          ) : (
            <span title={`And ${money(chat.claudeUsd)} on Claude`}>{money(chat.usd)} on OpenRouter</span>
          )}
          {chat.shared !== null && (
            <>
              {` · ${chat.shared.name}, sharing this chat with `}
              {chat.shared.with.map((one, n) => (
                <span key={one.id}>
                  {n > 0 && ", "}
                  <button
                    type="button"
                    className="hover:text-accent underline"
                    title="Open that harness: its thinking, its memory, its own exchange"
                    onClick={() => go({ chat: one.id, tab: "chat", ...FRESH })}
                  >
                    {one.name}
                  </button>
                </span>
              ))}
            </>
          )}
          {chat.from !== null && ` · begun from the memory of “${chat.from}”`}
        </span>
        <span className="flex-1" />
        {chat.state === "going" && (
          <Button
            disabled={!chat.ours || chat.pausing || chat.viewAsked || doing}
            title="Bring the thinker a fresh full view of memory: once it has finished the step it is on, it says what it is doing, and memory is chosen for that. Nothing leaves its context"
            onClick={() => void run(() => act("new-view", chat.id))}
          >
            <RefreshCw size={13} /> {chat.viewAsked ? "New view asked for" : "New view"}
          </Button>
        )}
        {chat.state === "going" ? (
          <Button disabled={!chat.ours || chat.pausing || doing} onClick={() => void run(() => act("pause", chat.id))}>
            <Pause size={13} /> {chat.shared === null ? "Pause" : "Pause all"}
          </Button>
        ) : (
          <Button main disabled={doing} onClick={() => void run(async () => setPlan(await act<Plan>("plan", chat.id)))}>
            <Play size={13} /> {chat.shared === null ? "Carry on" : "Carry all on"}
          </Button>
        )}
        <Menu.Root>
          <Menu.Trigger aria-label="More" className="text-soft hover:text-ink">
            <Ellipsis size={18} />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content align="end" className="bg-card border-line z-10 rounded-lg border p-1 shadow-lg">
              <Menu.Item className={item} onSelect={() => setOpen("settings")}>
                Settings
              </Menu.Item>
              <Menu.Item
                className={item}
                onSelect={() => {
                  setName(chat.name);
                  setOpen("rename");
                }}
              >
                Rename
              </Menu.Item>
              <Menu.Item className={item} onSelect={() => setOpen("share")}>
                Share this chat with another harness
              </Menu.Item>
              {chat.shared !== null && (
                <Menu.Item className={item} onSelect={() => void run(() => act("unshare", chat.id))}>
                  Take {chat.shared.name} out of the shared chat
                </Menu.Item>
              )}
              <Menu.Item className={item} onSelect={() => go({ chat: null, tab: "chat", ...FRESH, from: chat.id })}>
                New chat from its memory
              </Menu.Item>
              <Menu.Item className={item} onSelect={() => void run(() => act("reveal", chat.id))}>
                Open its folder
              </Menu.Item>
              <Menu.Item className={`${item} text-bad`} onSelect={() => setOpen("delete")}>
                Delete
              </Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      </div>
      {chat.state === "going" ? (
        <UnderWay />
      ) : (
        chat.why !== null && (
          <p className={`px-4 text-[12px] ${chat.state === "failed" ? "text-bad" : "text-soft"}`}>{chat.why}</p>
        )
      )}
      {error !== null && <Failed error={error} />}
      <nav className="flex items-center gap-1 px-3 pt-1">
        {TABS.filter((one) => one !== "internal" || chat.internal).map((one) => (
          <button
            type="button"
            key={one}
            aria-current={tab === one ? "page" : undefined}
            className={`-mb-px border-b-2 px-2 py-1.5 first-letter:uppercase ${tab === one ? "border-accent font-medium" : "text-soft hover:text-ink border-transparent"}`}
            onClick={() => go({ tab: one })}
          >
            {one === "internal" ? "internal chat" : one}
          </button>
        ))}
        <span className="flex-1" />
        {at !== null && (
          <span className="bg-warn/15 text-warn mb-1 flex items-center gap-2 rounded-full px-2.5 py-0.5 text-[12px] tabular-nums">
            As it was {clock(at, chat.zone, "day")}, {clock(at, chat.zone)}
            <button
              type="button"
              className="inline-flex items-center gap-0.5 underline"
              onClick={() => go({ at: null })}
            >
              <X size={12} /> back to now
            </button>
          </span>
        )}
      </nav>
      {plan !== null && (
        <Confirm
          plan={plan}
          label="Carry on"
          onNo={() => setPlan(null)}
          onYes={async () => {
            await act("carry-on", chat.id, { confirmed: plan.words });
            setPlan(null);
          }}
        />
      )}
      {open === "settings" && <ChatSettings onClose={() => setOpen(null)} />}
      {open === "share" && <ShareChat onClose={() => setOpen(null)} />}
      {open === "rename" && (
        <Panel title="Rename" onClose={() => setOpen(null)}>
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await act("rename", chat.id, { name });
                setOpen(null);
              });
            }}
          >
            <input aria-label="Name" className={field} value={name} onChange={(event) => setName(event.target.value)} />
            <Button main type="submit">
              Rename
            </Button>
          </form>
        </Panel>
      )}
      {open === "delete" && (
        <Panel title="Delete this chat?" onClose={() => setOpen(null)}>
          <p>
            “{chat.name}” goes for good: its messages, its memory, its log and its containers (one kept from before a
            folder was added stays in Docker, with “before” in its name). The folder it worked in is not touched.
          </p>
          {error !== null && <Failed error={error} />}
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => setOpen(null)}>Keep it</Button>
            <Button
              className="border-bad! text-bad!"
              disabled={doing}
              onClick={() =>
                void run(async () => {
                  await act("delete", chat.id);
                  go({ chat: null, tab: "chat", ...FRESH });
                })
              }
            >
              Delete it
            </Button>
          </div>
        </Panel>
      )}
    </header>
  );
}
