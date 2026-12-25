/** The page: the chats down its side, and the one open. */

import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { PanelLeftClose, PanelLeftOpen, Pin, Plus } from "lucide-react";
import { Component, type ReactNode, StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import type { Chat } from "../types.ts";
import { age, Drawer, Failed, Mark, money, Panel, useKept } from "./bits.tsx";
import { CallsTab, CallWhole } from "./calls.tsx";
import { ChatTab } from "./chat.tsx";
import { act, ChatOpen, FRESH, go, queries, read, type Tab, usePlace } from "./data.ts";
import { FilesTab } from "./files.tsx";
import { Header } from "./header.tsx";
import { MemoryTab } from "./memory.tsx";
import { DreamerTab, LearningTab } from "./passes.tsx";
import { NewChat } from "./start.tsx";
import { StatusTab } from "./status.tsx";
import { StepWhole, Work } from "./steps.tsx";
import { TimelineTab } from "./timeline.tsx";

const PLACES: Record<Tab, () => ReactNode> = {
  chat: () => <ChatTab key="chat" first="chat" />,
  internal: () => <ChatTab key="internal" first="internal" />,
  thinker: () => <Work key="thinker" who={["thinker", "curator", "run"]} empty="The thinker has done nothing yet." />,
  speaker: () => <Work key="speaker" who={["speaker"]} empty="The speaker has done nothing yet." />,
  status: () => <StatusTab />,
  learning: () => <LearningTab />,
  dreamer: () => <DreamerTab />,
  memory: () => <MemoryTab />,
  timeline: () => <TimelineTab />,
  calls: () => <CallsTab />,
  files: () => <FilesTab />,
};

/** A place that fails says so, and leaves the rest of the page standing. */
class Caught extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null };
  static getDerivedStateFromError = (error: Error) => ({ error });
  override render(): ReactNode {
    return this.state.error === null ? this.props.children : <Failed error={this.state.error} />;
  }
}

function ChatRow({ chat, open }: { chat: Chat; open: boolean }) {
  const pin = async (): Promise<void> => {
    await act("pin", chat.id, { pinned: !chat.pinned });
    await queries.invalidateQueries({ queryKey: ["chats"] });
  };
  return (
    <div className={`group flex items-center rounded-md ${open ? "bg-accent/12" : "hover:bg-well"}`}>
      <button
        type="button"
        aria-current={open ? "page" : undefined}
        title={`${chat.why ?? chat.state}${chat.standIn ? ", stand-in models" : `, ${money(chat.usd)} on OpenRouter`}${chat.pinned ? `, in ${chat.folder}` : ""}`}
        className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1 text-left"
        onClick={() => go({ chat: chat.id, ...FRESH })}
      >
        <Mark state={chat.state} />
        <span className="min-w-0 flex-1 truncate">{chat.name}</span>
        <span className="text-soft text-[12px]">{age(chat.moved)}</span>
      </button>
      <button
        type="button"
        aria-pressed={chat.pinned}
        aria-label={chat.pinned ? "Unpin" : "Pin to the top"}
        title={chat.pinned ? "Unpin" : "Pin to the top"}
        className={`hover:text-accent mr-1 rounded p-1 focus-visible:opacity-100 ${chat.pinned ? "text-accent" : "text-soft opacity-0 group-hover:opacity-100"}`}
        onClick={() => void pin()}
      >
        <Pin size={12} className={chat.pinned ? "fill-current" : ""} />
      </button>
    </div>
  );
}

function Sidebar({ open }: { open: string | null }) {
  const chats = useQuery({ queryKey: ["chats"], queryFn: () => read<Chat[]>("chats"), refetchInterval: 4000 });
  const all = chats.data ?? [];
  // (a pinned one is at the top, and not with its folder's as well)
  const byFolder = Object.entries(
    Object.groupBy(
      all.filter((one) => !one.pinned),
      (one) => one.folder,
    ),
  );
  const pinned = all.filter((one) => one.pinned);
  const groups = [...(pinned.length === 0 ? [] : [["Pinned", pinned] as const]), ...byFolder];
  const [kept, keep] = useKept("sidebar", "open");
  const isOpen = kept === "open";
  const begin = () => go({ chat: null, tab: "chat", ...FRESH });
  const icon = "hover:bg-well text-soft hover:text-ink rounded-md p-2";
  const fold = (
    <button
      type="button"
      className={icon}
      title={isOpen ? "Hide the chats" : "Show the chats"}
      aria-label={isOpen ? "Hide the chats" : "Show the chats"}
      aria-expanded={isOpen}
      onClick={() => keep(isOpen ? "closed" : "open")}
    >
      {isOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
    </button>
  );
  if (!isOpen) {
    return (
      <aside className="border-line bg-card flex shrink-0 flex-col items-center gap-1 border-r p-1.5">
        {fold}
        <button type="button" className={icon} title="New chat" aria-label="New chat" onClick={begin}>
          <Plus size={16} />
        </button>
      </aside>
    );
  }
  return (
    <Drawer name="chats" at="left" first="256px" most="40%" className="bg-card">
      <div className="flex items-center gap-1 p-2">
        <button
          type="button"
          className="hover:bg-well flex flex-1 items-center gap-2 rounded-md px-2 py-1.5 font-medium"
          onClick={begin}
        >
          <Plus size={15} /> New chat
        </button>
        {fold}
      </div>
      <nav className="min-h-0 flex-1 space-y-3 overflow-y-auto px-2 pb-4">
        {chats.error !== null && <Failed error={chats.error} />}
        {groups.map(([folder, list = []]) => (
          <div key={folder}>
            <h2 className="text-soft truncate px-2 text-[12px]" title={folder}>
              {folder.split("/").at(-1)}
            </h2>
            {list.map((one) => (
              <ChatRow key={one.id} chat={one} open={one.id === open} />
            ))}
          </div>
        ))}
      </nav>
    </Drawer>
  );
}

function OpenChat({ id }: { id: string }) {
  const { tab, call, step } = usePlace();
  // (asked often, and light: everything else is read again only when this has changed)
  const version = useQuery({
    queryKey: ["version", id],
    queryFn: () => read<string>("version", { chat: id }),
    refetchInterval: 1000,
  });
  const chat = useQuery({
    queryKey: ["chat", id, version.data],
    queryFn: () => read<Chat>("chat", { chat: id }),
    enabled: version.data !== undefined,
    placeholderData: (had) => (had?.id === id ? had : undefined),
  });
  const name = chat.data?.name;
  useEffect(() => {
    document.title = name ?? "Harness";
  }, [name]);
  const error = version.error ?? chat.error;
  if (error !== null) {
    return <Failed error={error} />;
  }
  if (chat.data === undefined || version.data === undefined) {
    return null;
  }
  return (
    <ChatOpen value={{ chat: chat.data, version: version.data }}>
      <Header />
      <div className="min-h-0 flex-1">
        <Caught key={tab}>{PLACES[tab]()}</Caught>
      </div>
      {call !== null && (
        <Panel side title={`Call ${call}`} onClose={() => go({ call: null })}>
          <CallWhole id={call} />
        </Panel>
      )}
      {call === null && step !== null && (
        <Panel side title="What it did" onClose={() => go({ step: null })}>
          <StepWhole id={step} />
        </Panel>
      )}
    </ChatOpen>
  );
}

function App() {
  const { chat } = usePlace();
  return (
    <div className="flex h-full">
      <Sidebar open={chat} />
      <main className="flex min-w-0 flex-1 flex-col">
        {chat === null ? <NewChat /> : <OpenChat key={chat} id={chat} />}
      </main>
    </div>
  );
}

const app = document.getElementById("app");
if (app !== null) {
  createRoot(app).render(
    <StrictMode>
      <QueryClientProvider client={queries}>
        <App />
      </QueryClientProvider>
    </StrictMode>,
  );
}
