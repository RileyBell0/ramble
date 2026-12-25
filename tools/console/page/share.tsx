/** Another harness brought into this chat: which, and what each is called there. */

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Chat } from "../types.ts";
import { Button, Choice, Failed, field, Panel } from "./bits.tsx";
import { act, queries, read, useChat } from "./data.ts";
import { useDoing } from "./start.tsx";

export function ShareChat({ onClose }: { onClose: () => void }) {
  const { chat } = useChat();
  const chats = useQuery({ queryKey: ["chats"], queryFn: () => read<Chat[]>("chats") });
  const [other, setOther] = useState("");
  const [name, setName] = useState(chat.shared?.name ?? "");
  const [theirName, setTheirName] = useState("");
  const { doing, error, run } = useDoing();
  const here = [chat.id, ...(chat.shared?.with ?? []).map((one) => one.id)];
  const could = (chats.data ?? []).filter(
    (one) => !here.includes(one.id) && one.shared === null && one.standIn === chat.standIn,
  );
  const picked = could.find((one) => one.id === other);
  return (
    <Panel title="Share this chat with another harness" onClose={onClose}>
      <form
        className="space-y-3 text-[14px] leading-[22px]"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await act("share", chat.id, { name, other, theirName });
            await queries.invalidateQueries();
            onClose();
          });
        }}
      >
        <p>
          From then on, what anyone says here reaches both. Each keeps its own memory, its own folder and its own
          exchange with its thinker, and neither sees what was said in the other's chat before.
        </p>
        <Choice
          label="The other harness"
          value={other}
          set={setOther}
          none="Choose its chat"
          of={could.map((one) => ({ value: one.id, name: one.name }))}
        />
        <div className="grid grid-cols-2 gap-2">
          <input
            aria-label="What this harness is called"
            className={field}
            placeholder="This one's name"
            value={name}
            disabled={chat.shared !== null}
            onChange={(event) => setName(event.target.value)}
          />
          <input
            aria-label="What the other harness is called"
            className={field}
            placeholder="The other's name"
            value={theirName}
            onChange={(event) => setTheirName(event.target.value)}
          />
        </div>
        {picked !== undefined && picked.folder === chat.folder && (
          <p className="text-warn">Both work in {chat.folder}, so each can change the other's files.</p>
        )}
        <p className="text-soft text-[12px]">
          They are carried on and paused together. Nothing stops them talking to each other until you pause them.
        </p>
        {error !== null && <Failed error={error} />}
        <div className="flex items-center justify-end gap-2">
          {(chat.state === "going" || picked?.state === "going") && (
            <span className="text-soft">Pause both chats first.</span>
          )}
          <Button
            main
            type="submit"
            disabled={
              doing ||
              picked === undefined ||
              name.trim() === "" ||
              theirName.trim() === "" ||
              chat.state === "going" ||
              picked.state === "going"
            }
          >
            Share the chat
          </Button>
        </div>
      </form>
    </Panel>
  );
}
