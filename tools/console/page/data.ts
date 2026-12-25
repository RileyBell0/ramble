/** Reading from the server, and where the page stands: kept in the address, so any place can be reloaded or linked. */

import { keepPreviousData, QueryClient, useQuery } from "@tanstack/react-query";
import { createContext, useContext, useSyncExternalStore } from "react";
import type { Chat, MemoryRow, Numbered, Step } from "../types.ts";

export const queries = new QueryClient({
  defaultOptions: { queries: { retry: 1, gcTime: 20_000, staleTime: Infinity } },
});

type Values = Record<string, string | number | null | undefined>;
const query = (values: Values): string =>
  new URLSearchParams(
    Object.entries(values).flatMap(([name, value]) => (value == null || value === "" ? [] : [[name, String(value)]])),
  ).toString();

async function asked<T>(response: Response): Promise<T> {
  const body: unknown = await response.json();
  if (!response.ok) {
    throw new Error((body as { why: string }).why); // cast: the server's own refusal
  }
  return body as T; // cast: the server's answer, typed by `types.ts` on both sides
}
export const read = async <T>(what: string, values: Values = {}): Promise<T> =>
  asked<T>(await fetch(`/api/${what}?${query(values)}`));
export const act = async <T>(what: string, chat: string, body: object = {}): Promise<T> =>
  asked<T>(
    await fetch(`/api/${what}?${query({ chat })}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

// -- where the page stands -------------------------------------------------------------------------------------------

export const TABS = [
  "chat",
  "internal",
  "status",
  "thinker",
  "speaker",
  "learning",
  "dreamer",
  "memory",
  "timeline",
  "calls",
  "files",
] as const;
export type Tab = (typeof TABS)[number];
/** `at`: the moment being looked at, in seconds (null: now). `memory`: the one picked. `call`, `step`: the one open. */
type Place = {
  chat: string | null;
  tab: Tab;
  at: number | null;
  memory: string | null;
  /** the entry of it to bring into sight */
  entry: string | null;
  call: number | null;
  step: number | null;
  /** which part of its tab is open, where it has several (null: the first) */
  view: string | null;
  /** the file open in the Files tab, with whose it is */
  file: string | null;
  /** the chat whose memory a new chat begins from */
  from: string | null;
};

function placeIn(hash: string): Place {
  const [path = "", values = ""] = hash.replace(/^#\/?/, "").split("?");
  const [chat = "", tab = ""] = path.split("/");
  const q = new URLSearchParams(values);
  const number = (name: string): number | null => (q.has(name) ? Number(q.get(name)) : null);
  return {
    chat: chat || null,
    tab: TABS.find((one) => one === tab) ?? "chat",
    at: number("at"),
    memory: q.get("memory"),
    entry: q.get("entry"),
    call: number("call"),
    step: number("step"),
    view: q.get("view"),
    file: q.get("file"),
    from: q.get("from"),
  };
}
export function go(to: Partial<Place>): void {
  const now = placeIn(location.hash);
  const moved = to.tab !== undefined && to.tab !== now.tab;
  const { chat, tab, ...rest } = {
    ...now,
    ...(moved ? { view: null } : {}),
    ...(to.memory === undefined ? {} : { entry: null }),
    ...to,
  };
  const values = query(rest);
  location.hash = `/${chat ?? ""}/${tab}${values === "" ? "" : `?${values}`}`;
}
export function usePlace(): Place {
  const hash = useSyncExternalStore(
    (changed) => {
      window.addEventListener("hashchange", changed);
      return () => window.removeEventListener("hashchange", changed);
    },
    () => location.hash,
  );
  return placeIn(hash);
}

/** Nothing picked: how any chat opens. */
export const FRESH = {
  at: null,
  memory: null,
  entry: null,
  call: null,
  step: null,
  view: null,
  file: null,
  from: null,
} as const;

// -- the chat open ---------------------------------------------------------------------------------------------------

/** The chat open, and a mark that changes whenever it has written anything. */
export const ChatOpen = createContext<{ chat: Chat; version: string } | null>(null);
export function useChat(): { chat: Chat; version: string } {
  const open = useContext(ChatOpen);
  if (open === null) {
    throw new Error("no chat is open");
  }
  return open;
}

/** Something of the chat open, read again as it changes; what was shown stays until the new is in. */
export function useOf<T>(
  what: string,
  values: Values = {},
  version?: string | number,
  on = true,
  every: number | false = false,
) {
  const { chat, version: newest } = useChat();
  return useQuery({
    queryKey: [what, chat.id, values, version ?? newest],
    queryFn: () => read<T>(what, { chat: chat.id, ...values }),
    placeholderData: keepPreviousData,
    enabled: on,
    refetchInterval: every,
  });
}

/** What the numbers shown in a call, or in the calls of a thing done, stand for. */
export const useNumbered = (of: { call: number } | { step: number }) => useOf<Numbered>("numbered", of).data ?? {};

/** The times its memory was written to. The memory is read again only when there is a new one. */
export const useSteps = () => useOf<Step[]>("steps");
export function useOfMemory<T>(what: string, values: Values = {}, on = true) {
  const steps = useSteps().data;
  return useOf<T>(what, values, steps?.length ?? 0, on && steps !== undefined);
}
/** What each memory is called, by its id. */
export function useTitles(): (id: string) => string {
  const list = useOfMemory<MemoryRow[]>("memories").data;
  return (id) => list?.find((one) => one.id === id)?.title ?? "a memory";
}
