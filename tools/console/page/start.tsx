/** Running a chat: a new one, one carried on, and what one runs on. */

import { useQuery } from "@tanstack/react-query";
import { Folder } from "lucide-react";
import { useState } from "react";
import type { Chat, Choices, Plan, Settings } from "../types.ts";
import { Button, Choice, Failed, field, named, Panel, Shown, useKept, YOUR_NAME } from "./bits.tsx";
import { act, FRESH, go, queries, read, useChat, usePlace } from "./data.ts";

/** What went wrong with something asked, and whether it is still being done. */
export function useDoing() {
  const [doing, setDoing] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const run = async (work: () => Promise<unknown>): Promise<void> => {
    setDoing(true);
    setError(null);
    try {
      await work();
      await queries.invalidateQueries();
    } catch (fault) {
      setError(fault instanceof Error ? fault : new Error(String(fault)));
    } finally {
      setDoing(false);
    }
  };
  return { doing, error, run };
}

/** Exactly what is about to run, to be agreed to. */
export function Confirm({
  plan,
  label,
  onYes,
  onNo,
}: {
  plan: Plan;
  label: string;
  onYes: () => Promise<unknown>;
  onNo: () => void;
}) {
  const { doing, error, run } = useDoing();
  return (
    <Panel title={label} onClose={onNo}>
      <p className="text-[14px] leading-[22px] whitespace-pre-line">{plan.words}</p>
      {plan.fault !== null && <p className="text-bad mt-3">It cannot start: {plan.fault}</p>}
      {error !== null && <Failed error={error} />}
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onNo}>Cancel</Button>
        <Button main disabled={doing || plan.fault !== null} onClick={() => void run(onYes)}>
          {doing ? "Starting…" : label}
        </Button>
      </div>
    </Panel>
  );
}

function FolderField({ value, set, label }: { value: string; set: (to: string) => void; label: string }) {
  const { doing, error, run } = useDoing();
  const choose = async (): Promise<void> => {
    const chosen = await act<string | null>("choose-folder", "");
    if (chosen !== null) {
      set(chosen);
    }
  };
  return (
    <div>
      <div className="flex gap-2">
        <input
          aria-label={label}
          className={field}
          placeholder="/Users/…"
          value={value}
          onChange={(e) => set(e.target.value)}
        />
        <Button disabled={doing} onClick={() => void run(choose)}>
          <Folder size={14} /> {doing ? "Choosing…" : "Choose"}
        </Button>
      </div>
      {error !== null && <Failed error={error} />}
    </div>
  );
}

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="grid grid-cols-[130px_1fr] items-start gap-3">
    <span className="text-soft pt-1.5">{label}</span>
    <div className="space-y-1.5">{children}</div>
  </div>
);
function Choose({ value, of, set, label }: { value: string; of: string[]; set: (to: string) => void; label: string }) {
  return <Choice label={label} value={value} of={named(new Set([value, ...of]))} set={set} />;
}

const STEPS = [
  { step: "dreamer", name: "Dreamer", what: "Going back over older memories to tidy them." },
  { step: "memory summaries", name: "Memory summaries", what: "Written again when a memory changes." },
  { step: "first look", name: "First looks", what: "A first reading of each file, message or result met." },
] as const;

/** A model and how hard it works. `none`: what having none of its own is called, where that may be. */
function ModelAt({
  label,
  value,
  of,
  efforts,
  none,
  set,
}: {
  label: string;
  value: { model: string; effort: string } | null;
  of: string[];
  efforts: string[];
  none?: string;
  set: (to: { model: string; effort: string }) => void;
}) {
  const { model, effort } = value ?? { model: "", effort: "" };
  return (
    <div className="grid grid-cols-[1fr_120px] gap-2">
      <Choice
        label={`${label}: model`}
        value={model}
        of={named(new Set([...(model === "" ? [] : [model]), ...of]))}
        set={(to) => set({ model: to, effort })}
        {...(none === undefined ? {} : { none })}
      />
      {value !== null && (
        <Choose label={`${label}: effort`} value={effort} of={efforts} set={(to) => set({ model, effort: to })} />
      )}
    </div>
  );
}

/** What a chat runs on. `fixed`: it has begun, so its folder and whether its models are live stay. */
function SettingsForm({
  settings: s,
  set,
  choices,
  fixed = false,
}: {
  settings: Settings;
  set: (to: Settings) => void;
  choices: Choices;
  fixed?: boolean;
}) {
  const speaker = s.speaker ?? choices.speaker;
  return (
    <div className="space-y-3">
      <Row label="Works in">
        {fixed ? (
          <p className="pt-1.5">{s.folder}</p>
        ) : (
          <FolderField label="Works in" value={s.folder} set={(folder) => set({ ...s, folder })} />
        )}
      </Row>
      <Row label="Can also reach">
        {s.folders.map((one, n) => (
          <div key={n} className="flex items-start gap-2">
            <div className="flex-1">
              <FolderField
                label="Can also reach"
                value={one}
                set={(to) => set({ ...s, folders: s.folders.with(n, to) })}
              />
            </div>
            <Button onClick={() => set({ ...s, folders: s.folders.toSpliced(n, 1) })}>Remove</Button>
          </div>
        ))}
        <Button onClick={() => set({ ...s, folders: [...s.folders, ""] })}>Add a folder</Button>
      </Row>
      {!fixed && (
        <Row label="Models">
          <Choose
            label="Models"
            value={s.standIn ? "Stand-in: made-up answers, nothing spent" : "Live: spends money"}
            of={["Stand-in: made-up answers, nothing spent", "Live: spends money"]}
            set={(to) => set({ ...s, standIn: to.startsWith("Stand-in") })}
          />
        </Row>
      )}
      <Row label="Speaker">
        <label className="flex items-center gap-1.5 pt-1.5">
          <input
            type="checkbox"
            checked={s.speaker !== null}
            onChange={(e) => set({ ...s, speaker: e.target.checked ? speaker : null })}
          />
          Add a speaker: a stronger model at the front that replies quickly and handles the thinker for you
        </label>
        {s.speaker !== null && !s.standIn && (
          <ModelAt
            {...{ label: "Speaker", value: speaker, of: choices.claude, efforts: choices.efforts }}
            set={(to) => set({ ...s, speaker: { ...speaker, ...to } })}
          />
        )}
        {s.speaker !== null && !s.standIn && (
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={speaker.onPlan}
              onChange={(e) => set({ ...s, speaker: { ...speaker, onPlan: e.target.checked } })}
            />
            On your Claude plan, through Claude Code (uses the plan's limits, not API money)
          </label>
        )}
      </Row>
      {!s.standIn && (
        <>
          <Row label="Thinker">
            <ModelAt
              {...{ label: "Thinker", value: s.thinker, of: choices.thinkers, efforts: choices.thinkerEfforts }}
              set={(to) => set({ ...s, thinker: to })}
            />
          </Row>
          {STEPS.map(({ step, name, what }) => {
            const on = s.claude[step];
            const usual = choices.defaults.claude[step] ?? { model: "", effort: "low" };
            const put = (to: Settings["claude"][typeof step]): void =>
              set({ ...s, claude: { ...s.claude, [step]: to } });
            return (
              <Row key={step} label={name}>
                <ModelAt
                  {...{
                    label: name,
                    value: on,
                    of: choices.claude,
                    efforts: choices.efforts,
                    none: "Same as the rest",
                  }}
                  set={(to) => put(to.model === "" ? null : { ...to, effort: to.effort || usual.effort })}
                />
                <p className="text-soft text-[12px]">{what}</p>
              </Row>
            );
          })}
          <Row label="The rest">
            <Choose label="The rest" value={s.others} of={choices.others} set={(others) => set({ ...s, others })} />
            <p className="text-soft text-[12px]">
              Splitting the work into regions, tying what was learned to the memory, and the summaries of a region and
              of the speaker's chat. Learning's note-taking and filing are on{" "}
              {choices.notes.find((one) => one === s.thinker.model) ?? choices.notes[0]}.
            </p>
          </Row>
        </>
      )}
    </div>
  );
}

const useChoices = () => useQuery({ queryKey: ["choices"], queryFn: () => read<Choices>("choices") });

/** A new chat, begun with nothing learned or with a copy of what another has. */
export function NewChat() {
  const { from } = usePlace();
  const [folder] = useKept("folder", "");
  const choices = useChoices();
  const theirs = useQuery({
    queryKey: ["settings", from],
    queryFn: () => read<Settings>("settings", { chat: from }),
    enabled: from !== null,
  });
  return (
    <Shown of={choices}>
      {(given) =>
        from === null ? (
          <NewChatForm key="none" choices={given} from={null} began={{ ...given.defaults, folder }} />
        ) : (
          <Shown of={theirs}>
            {(settings) => <NewChatForm key={from} choices={given} from={from} began={settings} />}
          </Shown>
        )
      }
    </Shown>
  );
}

/** Which chat's memory it begins with. */
function MemoryFrom({ from }: { from: string | null }) {
  const chats = useQuery({ queryKey: ["chats"], queryFn: () => read<Chat[]>("chats") });
  return (
    <Row label="Memory">
      <Choice
        label="Memory"
        value={from ?? ""}
        set={(to) => go({ from: to || null })}
        none="Empty"
        of={(chats.data ?? []).map((one) => ({
          value: one.id,
          name: `A copy of “${one.name}”${one.standIn ? ", stand-in models" : ""}`,
        }))}
      />
      {from !== null && (
        <p className="text-soft text-[12px]">
          Its notes and shared folder are copied too, and it has the same folder and kind of models. Any other file that
          chat made in its container stays there.
        </p>
      )}
    </Row>
  );
}

function NewChatForm({ choices, from, began }: { choices: Choices; from: string | null; began: Settings }) {
  const [, keepFolder] = useKept("folder", "");
  const [settings, set] = useState<Settings>(began);
  const [name, setName] = useKept("name", YOUR_NAME);
  const [text, setText] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const { doing, error, run } = useDoing();
  return (
    <form
      className="mx-auto w-full max-w-2xl space-y-4 overflow-y-auto p-8"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => setPlan(await act<Plan>("plan", "", { settings, memory: from })));
      }}
    >
      <h1 className="text-[18px] font-semibold">New chat</h1>
      <MemoryFrom from={from} />
      <SettingsForm settings={settings} set={set} choices={choices} fixed={from !== null} />
      <textarea
        aria-label="First message"
        className={`${field} field-sizing-content min-h-28 text-[14px]`}
        placeholder="Your first message"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="flex justify-between gap-2">
        <input
          aria-label="Your name"
          className={`${field} max-w-48`}
          placeholder="Your name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          main
          type="submit"
          disabled={doing || text.trim() === "" || name.trim() === "" || settings.folder.trim() === ""}
        >
          Start
        </Button>
      </div>
      {error !== null && <Failed error={error} />}
      {plan !== null && (
        <Confirm
          plan={plan}
          label="Start the chat"
          onNo={() => setPlan(null)}
          onYes={async () => {
            const id = await act<string>("start", "", {
              settings,
              memory: from,
              from: name,
              text,
              confirmed: plan.words,
            });
            keepFolder(settings.folder);
            go({ chat: id, tab: "chat", ...FRESH });
          }}
        />
      )}
    </form>
  );
}

/** The settings a chat is carried on with. */
export function ChatSettings({ onClose }: { onClose: () => void }) {
  const { chat } = useChat();
  const choices = useChoices();
  const had = useQuery({
    queryKey: ["settings", chat.id],
    queryFn: () => read<Settings>("settings", { chat: chat.id }),
  });
  const [changed, set] = useState<Settings | null>(null);
  const { doing, error, run } = useDoing();
  return (
    <Panel title="Settings" onClose={onClose}>
      <Shown of={choices}>
        {(given) => (
          <Shown of={had}>
            {(settings) => (
              <>
                <SettingsForm settings={changed ?? settings} set={set} choices={given} fixed />
                {error !== null && <Failed error={error} />}
                <div className="mt-4 flex items-center justify-end gap-2">
                  {chat.state === "going" && <span className="text-soft">Pause it to change these.</span>}
                  <Button
                    main
                    disabled={doing || changed === null || chat.state === "going"}
                    onClick={() =>
                      void run(async () => {
                        await act("change", chat.id, { settings: changed });
                        onClose();
                      })
                    }
                  >
                    Save
                  </Button>
                </div>
              </>
            )}
          </Shown>
        )}
      </Shown>
    </Panel>
  );
}
