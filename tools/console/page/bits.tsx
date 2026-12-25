/** The small pieces every place is made of. */

import { Check, ChevronDown, CircleAlert, CircleCheck, CirclePause, LoaderCircle, X } from "lucide-react";
import MarkdownIt from "markdown-it";
import { Dialog, Select } from "radix-ui";
import { type ButtonHTMLAttributes, type ReactNode, useMemo, useRef, useState } from "react";
import type { ChatState, Numbered } from "../types.ts";
import { go, useChat } from "./data.ts";

// -- times and figures -----------------------------------------------------------------------------------------------

const clocks = new Map<string, Intl.DateTimeFormat>();
/** A moment in the chat's own zone. */
export function clock(at: number, zone: string, how: "time" | "day" | "short" = "time"): string {
  const key = `${zone} ${how}`;
  let format = clocks.get(key);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      ...(how === "day"
        ? { weekday: "short", day: "numeric", month: "short" }
        : { hour: "2-digit", minute: "2-digit", ...(how === "time" ? { second: "2-digit" } : {}) }),
    });
    clocks.set(key, format);
  }
  return format.format(at * 1000);
}
export function span(seconds: number): string {
  if (seconds < 0.095) {
    return `${Math.round(seconds * 1000)} ms`;
  }
  if (seconds < 59.5) {
    return `${seconds < 9.95 ? seconds.toFixed(1) : Math.round(seconds)} s`;
  }
  const minutes = Math.round(seconds / 60);
  return minutes < 60
    ? `${Math.floor(seconds / 60)} min ${Math.floor(seconds % 60)} s`
    : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
export function age(at: number): string {
  const minutes = (Date.now() / 1000 - at) / 60;
  return minutes < 1
    ? "now"
    : minutes < 60
      ? `${Math.floor(minutes)}m`
      : minutes < 1440
        ? `${Math.floor(minutes / 60)}h`
        : `${Math.floor(minutes / 1440)}d`;
}
/** Whether a thing done, by its name, was only waiting. */
export const isWait = (what: string): boolean => /^waiting|^at rest/.test(what);
/** With a capital at its start. */
export const cap = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);
export const count = (n: number): string =>
  n < 1000 ? String(n) : n < 1e6 ? `${(n / 1000).toFixed(n < 1e4 ? 1 : 0)}k` : `${(n / 1e6).toFixed(1)}M`;
export const money = (usd: number): string =>
  usd === 0 ? "$0" : usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;

/** A time that, pressed, sets the whole page to look at that moment. */
export function Time({ at }: { at: number }) {
  const { chat } = useChat();
  return (
    <button
      type="button"
      className="text-soft hover:text-accent text-[12px] tabular-nums"
      title={`${clock(at, chat.zone, "day")}: look at everything as it was then`}
      onClick={() => go({ at })}
    >
      {clock(at, chat.zone)}
    </button>
  );
}

// -- pieces ----------------------------------------------------------------------------------------------------------

export function Button({
  main = false,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { main?: boolean }) {
  const look = main
    ? "bg-accent text-page border-accent hover:opacity-90"
    : "bg-card border-line hover:border-soft text-ink";
  return (
    <button
      type="button"
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[13px] whitespace-nowrap disabled:opacity-50 ${look} ${className}`}
      {...rest}
    />
  );
}
export const Chip = ({ children, onClick, title }: { children: ReactNode; onClick?: () => void; title?: string }) =>
  onClick === undefined ? (
    <span className="bg-well text-soft inline-block max-w-80 truncate rounded px-1.5 text-[12px]" title={title}>
      {children}
    </span>
  ) : (
    <button
      type="button"
      className="bg-well hover:text-accent inline-block max-w-80 truncate rounded px-1.5 text-left align-bottom text-[12px]"
      title={title}
      onClick={onClick}
    >
      {children}
    </button>
  );
/** A number a model was shown (M14, E532); pressed, its memory opens on the map, at the entry where it is one's. */
export function Handle({ is, numbers, title }: { is: string; numbers: Numbered; title?: string | undefined }) {
  const stands = numbers[is];
  return stands === undefined ? (
    <span title={title}>{is}</span>
  ) : (
    <button
      type="button"
      className="text-accent hover:underline"
      title={title ?? "Open its memory"}
      onClick={() => go({ tab: "memory", ...stands, call: null, step: null })}
    >
      {is}
    </button>
  );
}
/** A memory by its name; pressed, it opens. */
export const MemoryChip = ({ id, title }: { id: string; title: string }) => (
  <Chip title={title} onClick={() => go({ tab: "memory", memory: id })}>
    {title}
  </Chip>
);

const MARKS: Record<ChatState | "done", { icon: typeof X; look: string }> = {
  going: { icon: LoaderCircle, look: "text-accent motion-safe:animate-spin" },
  paused: { icon: CirclePause, look: "text-soft" },
  failed: { icon: CircleAlert, look: "text-bad" },
  new: { icon: CirclePause, look: "text-soft" },
  done: { icon: CircleCheck, look: "text-ok" },
};
export function Mark({ state }: { state: keyof typeof MARKS }) {
  const { icon: Icon, look } = MARKS[state];
  return <Icon size={14} className={`shrink-0 ${look}`} aria-label={state} />;
}

export const Empty = ({ children }: { children: ReactNode }) => (
  <div className="text-soft grid h-full place-items-center p-8 text-center">{children}</div>
);
/** A list read from its end, as a chat is: it opens at its newest and stays there as it grows, unless scrolled away. (Laid
 * out from the bottom up, so what is added above moves nothing on the screen.) */
export const FromNewest = ({ children }: { children: ReactNode }) => (
  <div className="flex h-full flex-col-reverse overflow-y-auto">
    <div className="mb-auto w-full py-3">{children}</div>
  </div>
);
export const Failed = ({ error }: { error: Error }) => (
  <div className="text-bad p-4" role="alert">
    {error.message}
  </div>
);
/** What a query gave, once it has. */
export function Shown<T>({
  of,
  children,
}: {
  of: { data: T | undefined; error: Error | null };
  children: (data: T) => ReactNode;
}) {
  if (of.data !== undefined) {
    return children(of.data);
  }
  return of.error === null ? <Empty>Reading…</Empty> : <Failed error={of.error} />;
}

export function Fold({ head, children, open = false }: { head: ReactNode; children: ReactNode; open?: boolean }) {
  const [is, set] = useState(open);
  return (
    <details open={is} onToggle={(event) => set(event.currentTarget.open)}>
      <summary className="text-soft hover:text-ink text-[12px] select-none">{head}</summary>
      {is && <div className="mt-1">{children}</div>}
    </details>
  );
}
/** Text exactly as it was, its start alone where it is long. */
export function Sent({ text, lines = 10, look = "sent" }: { text: string; lines?: number; look?: string }) {
  const [whole, set] = useState(false);
  const start = text
    .split("\n")
    .slice(0, lines)
    .join("\n")
    .slice(0, lines * 160);
  const long = start.length < text.length;
  return (
    <div>
      <div className={look}>{whole || !long ? text : `${start}…`}</div>
      {long && (
        <button type="button" className="text-accent text-[12px]" onClick={() => set(!whole)}>
          {whole ? "Show less" : `Show all ${count(text.length)} characters`}
        </button>
      )}
    </div>
  );
}
const markdown = new MarkdownIt({ linkify: true, breaks: true });
/** A message, its Markdown drawn (any HTML in it is shown as text). */
export function Markdown({ text }: { text: string }) {
  const html = useMemo(() => markdown.render(text), [text]);
  // biome-ignore lint/security/noDangerouslySetInnerHtml: markdown-it with `html` off escapes everything it was given
  return <div className="prose-chat" dangerouslySetInnerHTML={{ __html: html }} />;
}
/** A panel over the page: at its side for reading beside it, or in its middle for a question. */
export function Panel({
  title,
  onClose,
  children,
  side = false,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  side?: boolean;
}) {
  const { box, handle, width } = useWide("panel", "min(820px, 75vw)", "left");
  const place = side
    ? "right-0 top-0 h-full max-w-[95vw] border-l"
    : "left-1/2 top-[12vh] max-h-[76vh] w-[min(620px,92vw)] -translate-x-1/2 rounded-xl border";
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-10 bg-black/25" />
        <Dialog.Content
          ref={box}
          style={side ? { width } : {}}
          aria-describedby={undefined}
          className={`bg-card border-line fixed z-20 flex flex-col shadow-xl ${place}`}
        >
          <div className="border-line flex items-center gap-2 border-b px-4 py-2.5">
            <Dialog.Title className="min-w-0 flex-1 truncate font-semibold">{title}</Dialog.Title>
            <Dialog.Close aria-label="Close" className="text-soft hover:text-ink">
              <X size={16} />
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
          {side && handle}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export const field =
  "bg-card border-line w-full rounded-md border px-2.5 py-1.5 text-[13px] placeholder:text-soft focus-visible:border-accent";

/** One picked of several. `none`: what picking nothing is called, where that may be done (its value is ""). */
export function Choice({
  label,
  value,
  of,
  set,
  none,
  className = "",
}: {
  label: string;
  value: string;
  of: readonly { value: string; name: string }[];
  set: (to: string) => void;
  none?: string;
  className?: string;
}) {
  // (Radix keeps "" for itself)
  const all = [...(none === undefined ? [] : [{ value: NOTHING, name: none }]), ...of];
  return (
    <Select.Root value={value || NOTHING} onValueChange={(to) => set(to === NOTHING ? "" : to)}>
      <Select.Trigger
        aria-label={label}
        className={`${field} flex items-center justify-between gap-2 text-left data-[state=open]:border-accent ${className}`}
      >
        <span className="min-w-0 truncate">
          <Select.Value />
        </span>
        <Select.Icon asChild>
          <ChevronDown size={14} className="text-soft shrink-0" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={4}
          collisionPadding={8}
          className="bg-card border-line z-30 max-h-[min(420px,var(--radix-select-content-available-height))] max-w-[min(560px,90vw)] min-w-(--radix-select-trigger-width) overflow-hidden rounded-md border shadow-lg"
        >
          <Select.Viewport className="p-1">
            {all.map((one) => (
              <Select.Item
                key={one.value}
                value={one.value}
                className="data-highlighted:bg-accent/12 flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[13px] outline-none select-none"
              >
                <span className="min-w-0 flex-1 truncate">
                  <Select.ItemText>{one.name}</Select.ItemText>
                </span>
                <Select.ItemIndicator>
                  <Check size={13} className="text-accent" />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
const NOTHING = "(none)";
/** Texts to choose from, each called what it is. */
export const named = (all: Iterable<string>): { value: string; name: string }[] =>
  [...all].map((one) => ({ value: one, name: one }));

/** A choice kept in this browser. */
export function useKept(name: string, first: string): [string, (value: string) => void] {
  const [value, set] = useState(() => localStorage.getItem(name) ?? first);
  return [
    value,
    (to) => {
      localStorage.setItem(name, to);
      set(to);
    },
  ];
}

/** Who a message is from until another name is typed. */
export const YOUR_NAME = "You";

/** The least a side of the page may be made, in pixels. */
const LEAST_WIDE = 160;
/** The width of a side of the page, kept, and the edge it is dragged by. `edge`: which edge of it that is. */
function useWide(name: string, first: string, edge: "left" | "right") {
  const [kept, set] = useKept(`wide ${name}`, "");
  const box = useRef<HTMLDivElement>(null);
  const out = edge === "right" ? 1 : -1;
  const widen = (from: number, by: number): void => set(String(Math.round(Math.max(LEAST_WIDE, from + by * out))));
  const now = (): number => box.current?.getBoundingClientRect().width ?? 0;
  const handle = (
    // biome-ignore lint/a11y/useSemanticElements: an edge that is dragged, which a rule across the page is not
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`How wide: ${name}`}
      aria-valuenow={kept === "" ? undefined : Number(kept)}
      tabIndex={0}
      title="Drag to resize; double-click for the usual width"
      className={`hover:bg-accent/40 focus-visible:bg-accent/40 active:bg-accent/60 absolute top-0 z-10 h-full w-1.5 cursor-col-resize touch-none outline-none ${edge === "right" ? "right-0" : "left-0"}`}
      onDoubleClick={() => set("")}
      onKeyDown={(event) => {
        const by = { ArrowLeft: -20, ArrowRight: 20 }[event.key];
        if (by !== undefined) {
          event.preventDefault();
          widen(now(), by);
        }
      }}
      onPointerDown={(event) => {
        event.preventDefault();
        const [from, x, bar] = [now(), event.clientX, event.currentTarget];
        bar.setPointerCapture(event.pointerId);
        bar.onpointermove = (to) => widen(from, to.clientX - x);
        bar.onlostpointercapture = () => {
          bar.onpointermove = null;
        };
      }}
    />
  );
  return { box, handle, width: kept === "" ? first : `${kept}px` };
}

/** A side of the page that can be made wider or narrower. `at`: the side of the page it is on. `first`: how wide until
 * it is dragged; `most`: how wide it may be. */
export function Drawer({
  name,
  at,
  first,
  most = "60%",
  className = "",
  children,
}: {
  name: string;
  at: "left" | "right";
  first: string;
  most?: string;
  className?: string;
  children: ReactNode;
}) {
  const { box, handle, width } = useWide(name, first, at === "left" ? "right" : "left");
  return (
    <div
      ref={box}
      className={`border-line relative flex shrink-0 flex-col ${at === "left" ? "border-r" : "border-l"} ${className}`}
      style={{ width, maxWidth: most }}
    >
      {children}
      {handle}
    </div>
  );
}
