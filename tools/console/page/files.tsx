/** The files in the thinker's container, or the speaker's: where each puts things, what it wrote, and any of them read. */

import { ChevronRight, File, Folder as FolderIcon, HardDrive } from "lucide-react";
import { useState } from "react";
import type { FileRow, FileShown, Folder, Side, Wrote } from "../types.ts";
import { age, count, Drawer, Empty, Failed, Fold, Sent, Shown, Time } from "./bits.tsx";
import { go, useChat, useOf, usePlace } from "./data.ts";

const SIDES: readonly Side[] = ["thinker", "speaker"];

export function FilesTab() {
  const { file } = usePlace();
  // (kept in the address as `thinker:/home/thinker/notes/a.md`)
  const [, given, open = ""] = /^(thinker|speaker):(.*)$/.exec(file ?? "") ?? [];
  const side = SIDES.find((one) => one === given) ?? "thinker";
  const home = useFolder(side, "");
  return (
    <div className="flex h-full">
      <Drawer name="files" at="left" first="380px">
        <div className="flex gap-1 p-2">
          {SIDES.map((one) => (
            <button
              type="button"
              key={one}
              aria-pressed={one === side}
              className={`rounded-md px-2.5 py-1 capitalize ${one === side ? "bg-accent/12 font-medium" : "text-soft hover:bg-well"}`}
              onClick={() => go({ file: `${one}:` })}
            >
              {one}
            </button>
          ))}
        </div>
        <Shown of={home}>
          {({ state, home: at, mounts }) => (
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-2 pb-4">
              {state !== "running" && (
                <p className="text-soft px-1 text-[12px]">
                  {state === "gone"
                    ? "It has no container: one is made as the chat starts."
                    : "Its container is stopped, so only what is mounted from this machine is shown."}
                </p>
              )}
              {state !== "gone" && (
                <>
                  <ul key={side}>
                    <Row side={side} open={open} row={rootOf(at, "Its home")} started />
                    {state === "running" && <Row side={side} open={open} row={rootOf("/", "The whole container")} />}
                  </ul>
                  <Fold head={`Mounted from this machine (${mounts.length})`}>
                    <ul className="text-[12px]">
                      {mounts.map((one) => (
                        <li key={one.at} className="py-0.5 break-all">
                          {one.at} <span className="text-soft">is {one.from}</span>
                        </li>
                      ))}
                    </ul>
                  </Fold>
                </>
              )}
              <Written side={side} home={at} />
            </div>
          )}
        </Shown>
      </Drawer>
      <section className="min-w-0 flex-1 overflow-y-auto p-4">
        {open === "" ? <Empty>Pick a file to read it.</Empty> : <Open key={open} side={side} path={open} />}
      </section>
    </div>
  );
}

const rootOf = (path: string, name: string): FileRow => ({
  name,
  path,
  folder: true,
  size: 0,
  changed: 0,
  mounted: false,
});
/** Read again every few seconds while the chat goes: a command may write at any time, and the log would not say. */
const useFolder = (side: Side, path: string, on = true) => {
  const { chat } = useChat();
  return useOf<Folder>("files", { side, path }, chat.state, on, chat.state === "going" ? 4000 : false);
};

function Row({ side, open, row, started = false }: { side: Side; open: string; row: FileRow; started?: boolean }) {
  const [is, set] = useState(started);
  const inside = useFolder(side, row.path, row.folder && is);
  const lately = Date.now() / 1000 - row.changed < 600;
  const Icon = row.folder ? FolderIcon : File;
  return (
    <li>
      <button
        type="button"
        aria-expanded={row.folder ? is : undefined}
        title={row.mounted ? `${row.path}, a file of this machine` : row.path}
        className={`flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left ${row.path === open ? "bg-accent/12" : "hover:bg-well"}`}
        onClick={() => (row.folder ? set(!is) : go({ file: `${side}:${row.path}` }))}
      >
        <ChevronRight size={12} className={`shrink-0 ${row.folder ? (is ? "rotate-90" : "") : "invisible"}`} />
        <Icon size={13} className="text-soft shrink-0" />
        <span className="min-w-0 truncate">{row.name}</span>
        {row.mounted && <HardDrive size={11} className="text-soft shrink-0" aria-label="on this machine" />}
        <span className="flex-1" />
        {row.changed > 0 && (
          <span className={`text-[12px] ${lately ? "text-accent" : "text-soft"}`}>{age(row.changed)}</span>
        )}
      </button>
      {row.folder && is && (
        <ul className="ml-3.5">
          {inside.error !== null && <Failed error={inside.error} />}
          {inside.data?.files.length === 0 && <li className="text-soft px-1 text-[12px]">empty</li>}
          {inside.data?.files.map((one) => (
            <Row key={one.path} side={side} open={open} row={one} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** Where a path a tool was given is: from the home, and a note among the notes. */
const wholePath = ({ path, tool }: Wrote, home: string): string =>
  path.startsWith("/")
    ? path
    : path.startsWith("~/")
      ? `${home}${path.slice(1)}`
      : `${home}/${tool === "note" ? "notes/" : ""}${path}`;

function Written({ side, home }: { side: Side; home: string }) {
  const wrote = (useOf<Wrote[]>("wrote").data ?? []).filter((one) => one.who === side);
  return (
    <div>
      <h3 className="mb-1 px-1 font-semibold">Written with its tools</h3>
      {wrote.length === 0 && (
        <p className="text-soft px-1 text-[12px]">Nothing yet. What a command wrote is not listed.</p>
      )}
      <ul>
        {wrote.map((one) => (
          <li key={one.step} className="flex items-baseline gap-2 px-1 py-0.5">
            <button
              type="button"
              className="hover:text-accent min-w-0 flex-1 truncate text-left"
              title={wholePath(one, home)}
              onClick={() => go({ file: `${side}:${wholePath(one, home)}` })}
            >
              {one.path}
            </button>
            <button
              type="button"
              className="text-soft hover:text-accent text-[12px]"
              onClick={() => go({ step: one.step })}
            >
              {one.tool}
            </button>
            <Time at={one.at} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Open({ side, path }: { side: Side; path: string }) {
  const { chat, version } = useChat();
  const got = useOf<FileShown>("file", { side, path }, version, true, chat.state === "going" ? 4000 : false);
  return (
    <Shown of={got}>
      {({ size, changed, text, why }) => (
        <article className="space-y-2">
          <header className="flex flex-wrap items-baseline gap-x-3">
            <h2 className="font-mono text-[13px] font-semibold break-all">{path}</h2>
            <span className="text-soft text-[12px]">
              {count(size)} bytes, changed {age(changed) === "now" ? "just now" : `${age(changed)} ago`}
            </span>
          </header>
          {why !== null && <p className="text-soft">{why}</p>}
          {text !== null &&
            (text === "" ? <p className="text-soft">It is empty.</p> : <Sent text={text} lines={400} />)}
        </article>
      )}
    </Shown>
  );
}
