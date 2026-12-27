/**
 * The rehearsal's script of answers: what the stand-in providers (`standin.ts`) answer each part of `src/` with, as
 * plain data and small functions, so a later rehearsal can change it. Nothing here is sent to a real model.
 *
 * Every request is told apart by what it carries (the tools it offers, a notice's words, the system text), never by
 * order (`partOf`). Each part's answer is the simplest valid one for its step, in the tool-call shape that step takes:
 * enough for the step to complete and write real rows, and for the thinker a short line of real work in its container.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

/** One tool call as a stand-in answer makes it: its name and its arguments. */
export type Call = Readonly<{ name: string; args: Readonly<Record<string, unknown>> }>;

/** One answer: the visible reasoning, the text, and the calls. */
export type Answer = Readonly<{ reasoning: string; text: string; calls: readonly Call[] }>;

/** A request as the stand-in reads it, the same for both wires: its system text, its messages and tools as plain data. */
export type Seen = Readonly<{
  /** the system text (OpenRouter's first system message; Claude's `system`) */
  system: string;
  /** every message, in a plain form: role, its text, the calls an assistant message made, the call a tool result answers */
  messages: readonly Readonly<{
    role: string;
    text: string;
    calls: readonly Call[];
    callIds: readonly string[];
    answers?: string;
  }>[];
  /** the tools offered, by name, with their parameters */
  tools: ReadonlyMap<string, unknown>;
}>;

const SRC = join(import.meta.dir, "..", "..", "src");

/** A wording file's first line: a request carries it where it carries that file. */
const firstLine = (path: string): string => (readFileSync(join(SRC, path), "utf8").split("\n")[0] ?? "").trim();

const THINKER_PAUSE = firstLine("thinker/prompts/stream-pause.md");
const THINKER_CLEANUP = firstLine("thinker/prompts/stream-cleanup.md");
const SPEAKER_PAUSE = firstLine("speaker/prompts/pause.md");
const FRONT_SUMMARY = firstLine("work/instructions/summary.md");
const DREAMER_NEXT = firstLine("dreamer/prompts/keeping-area-next.md");
const SPEAKER_SUMMARY = firstLine("speaker/instructions/summary-speaker.md");
const RECORD_JOTTING = firstLine("learning/instructions/record-jotting.md");

/** Every part the stand-in tells apart, by the name a switch (`/control`) uses. */
export const PARTS = [
  "thinker",
  "thinker-pause",
  "thinker-cleanup",
  "speaker",
  "speaker-cleanup",
  "cutter",
  "hold",
  "record",
  "filing",
  "check",
  "link",
  "surfacing",
  "rate",
  "reinforce-links",
  "memory-summary",
  "memory-summary-flash",
  "reading",
  "reading-check",
  "front-summary",
  "speaker-summary",
  "dreamer",
  "unknown",
] as const;
export type Part = (typeof PARTS)[number];

/** The parameters' property names of an offered tool. */
function paramsOf(seen: Seen, tool: string): string[] {
  const properties = at(seen.tools.get(tool), "properties");
  return typeof properties === "object" && properties !== null ? Object.keys(properties) : [];
}

/** The last user message's text ("" none). */
const lastUser = (seen: Seen): string => seen.messages.findLast((one) => one.role === "user")?.text ?? "";

/** Which part sent the request, by what it carries. `claude`: it came on the Claude wire. */
export function partOf(seen: Seen, claude: boolean): Part {
  const has = (name: string): boolean => seen.tools.has(name);
  // (on Claude's wire the speaker, unless the request's tools are another part's: a step a run's `[claude]` puts there;
  // the speaker's own tools hold `reply`, which no other part's do)
  if (claude && (has("reply") || partOf(seen, false) === "unknown")) {
    return lastUser(seen).includes(SPEAKER_PAUSE) ? "speaker-cleanup" : "speaker";
  }
  if (has("recall") && has("open")) {
    const note = lastUser(seen);
    return note.includes(THINKER_PAUSE)
      ? "thinker-pause"
      : note.includes(THINKER_CLEANUP)
        ? "thinker-cleanup"
        : "thinker";
  }
  if (has("cut")) {
    return "cutter";
  }
  if (has("blocks_to_cut")) {
    return "hold";
  }
  if (has("create_memory")) {
    return "dreamer";
  }
  // Record's jotting call: no tools, told apart by its system text; then its filing step, by `place`
  if (seen.tools.size === 0 && seen.system.includes(RECORD_JOTTING)) {
    return "record";
  }
  // (the flash way's filing step has the one tool, `file`)
  if (has("place") || (seen.tools.size === 1 && has("file"))) {
    return "filing";
  }
  if (has("know") && has("jotted")) {
    return "reading";
  }
  if (has("holds")) {
    return "reading-check";
  }
  if (has("surface")) {
    return "surfacing";
  }
  if (has("rate")) {
    return "rate";
  }
  if (has("link")) {
    return paramsOf(seen, "link").includes("learning") ? "link" : "reinforce-links";
  }
  if (has("summary") && has("gist")) {
    return "memory-summary";
  }
  // (a memory's summary the flash way, its four parts in one call)
  if (has("summarise")) {
    return "memory-summary-flash";
  }
  if (has("summary")) {
    return seen.system.includes(SPEAKER_SUMMARY)
      ? "speaker-summary"
      : seen.system.includes(FRONT_SUMMARY)
        ? "front-summary"
        : "unknown";
  }
  return "unknown";
}

// -- the thinker's line of work -----------------------------------------------------------------------------------------

/**
 * One step of the thinker's scripted work: the calls it makes (none: it rests, saying `text`), and what it is thinking,
 * grown to about `REASONING_CHARS` so the live block reaches the cutter's size within a few steps
 * (`src/thinker/room.ts`: `CUT_AT` 8,000 characters, `REGION_CHARS` 8,000, `CHAIN_CHARS` 32,000: a run's own sizes,
 * reached by long reasoning rather than by changing them).
 */
type Step = Readonly<{ thought: string; calls?: readonly Call[]; text?: string }>;

/** About how long each step's reasoning is, in characters. */
const REASONING_CHARS = 4_200;

/**
 * The line of work for the first chat message: it reads the folder's files, runs a command, writes a note, tells the
 * speaker what it found, works on a while (enough blocks for regions to be cut and learned), and rests. Paths are
 * relative: a call starts in the folder worked in.
 */
export const FIRST_LINE: readonly Step[] = [
  {
    thought: "A message asks what the project folder holds. I will start with the README.",
    calls: [{ name: "read", args: { path: "README.md" } }],
  },
  {
    thought:
      "The README names a schedule file and a notes file. I will list the folder with a shell command to see sizes.",
    calls: [{ name: "shell", args: { command: "ls -la && wc -l *" } }],
  },
  {
    thought: "There are three files. The schedule is a small CSV; I will read it.",
    calls: [{ name: "read", args: { path: "schedule.csv" } }],
  },
  {
    thought: "I have the schedule. I will keep a note of what each file holds, so I can come back to it.",
    calls: [
      {
        name: "note",
        args: {
          path: "~/notes/project.md",
          text: "README: what the garden project is. schedule.csv: three watering days. notes.txt: open questions about the hose.",
        },
      },
    ],
  },
  {
    thought: "I will read the open questions in notes.txt before answering.",
    calls: [{ name: "read", args: { path: "notes.txt" } }],
  },
  {
    thought: "I can now tell the speaker what the folder holds.",
    calls: [
      {
        name: "discuss",
        args: {
          text: "The folder holds a README about a garden project, a watering schedule (Mon, Wed, Fri) and notes with two open questions about the hose.",
        },
      },
    ],
  },
  {
    thought: "While the speaker answers, I will count the watering days in the schedule to check my summary.",
    // (with a `cue`, so the rehearsal walks one whole: the command run without it, the look after its result)
    calls: [
      { name: "shell", args: { command: "grep -c water schedule.csv", cue: "what I read of the watering schedule" } },
    ],
  },
  {
    thought: "Three rows mention watering, as I said. I will look for any other mention of the hose.",
    calls: [{ name: "grep", args: { pattern: "hose" } }],
  },
  {
    thought: "Both mentions are in notes.txt. I will list the folder once more to be sure nothing else is there.",
    calls: [{ name: "glob", args: { pattern: "*" } }],
  },
  {
    thought: "Nothing else. I will write a short tally into the working folder for later.",
    calls: [{ name: "write", args: { path: "tally.txt", content: "watering days: 3\nopen questions: 2\n" } }],
  },
  {
    thought: "I will read the tally back to be sure it was written as I meant.",
    calls: [{ name: "read", args: { path: "tally.txt" } }],
  },
  {
    // (a share, so the rehearsal walks one whole: sent as one item, opened by the speaker)
    thought:
      "The tally is right. The speaker may want the README itself in front of it: I will share it, then I am done.",
    calls: [
      {
        name: "share",
        args: { to_share: [{ id: "S1", note: "The README, so we can both look at the project's own words." }] },
      },
    ],
  },
  {
    thought: "I have answered and checked it. I will rest until something new arrives.",
    text: "Done for now: the folder is summarised and the speaker has it.",
  },
];

/**
 * What the thinker does on each later wake: calls to mind what it knows of the schedule (`recall`, the curator's own
 * path), tells the speaker it has the new message, then rests.
 */
const ON_WAKE: readonly Step[] = [
  {
    thought: "A new message arrived. I will call to mind what I learned about the schedule first.",
    calls: [{ name: "recall", args: { what: "the garden's watering schedule" } }],
  },
  {
    thought: "That matches what I remember. I will answer it through the speaker.",
    calls: [
      {
        name: "discuss",
        // (and a `cue` on a word to the speaker: sent as it would be without it)
        args: {
          text: "Got your new message: the schedule still says Monday, Wednesday and Friday.",
          cue: "the open questions about the hose",
        },
      },
    ],
  },
  { thought: "Answered. I will rest.", text: "Rested after answering the new message." },
];

/** The wake at which it opens what is waiting, once: by its fourth several messages wait unopened. */
const OPENS_AT_WAKE = 3;

/**
 * The scripted step `n` (0 first): the first line, then the wake's steps over and over. Once, at its fourth wake, the
 * first of them also opens every message waiting (so an `open` of several messages is walked; the messages forwarded to
 * it are longer than a notice shows, and it otherwise opens none).
 */
function thinkerStep(n: number): Step {
  const first = FIRST_LINE[n];
  if (first !== undefined) {
    return first;
  }
  const waking = ON_WAKE[0];
  if (n === FIRST_LINE.length + OPENS_AT_WAKE * ON_WAKE.length && waking !== undefined) {
    return { ...waking, calls: [{ name: "open", args: {} }, ...(waking.calls ?? [])] };
  }
  const after = (n - FIRST_LINE.length) % ON_WAKE.length;
  return ON_WAKE[after] ?? { thought: "Resting.", text: "Resting." };
}

/** A thought grown to about `REASONING_CHARS` with plain working sentences about the step, numbered so none repeat. */
function grown(thought: string, n: number): string {
  const lines = [thought];
  for (let i = 1; lines.join(" ").length < REASONING_CHARS; i += 1) {
    lines.push(
      `Working note ${n}.${i}: I keep in mind what the message asked, what the files said so far, and what is left to check before answering; nothing here changes the plan.`,
    );
  }
  return lines.join(" ");
}

/**
 * The thinker's answer at step `n`. Its `open` names the last message its notifications listed in part (`seen`), which
 * opens every unopened one before it too; with none listed, it makes no `open` (an `open` must name what it opens).
 */
export function thinkerAnswer(n: number, seen: Seen): Answer {
  const step = thinkerStep(n);
  const listed = seen.messages.flatMap((one) =>
    one.role !== "assistant"
      ? [...one.text.matchAll(/<message id="(C\d+)"[^>]*shown="in part"/g)].flatMap((each) => each[1] ?? [])
      : [],
  );
  const last = listed.at(-1);
  const calls = (step.calls ?? []).flatMap((call) =>
    call.name !== "open" ? [call] : last === undefined ? [] : [{ ...call, args: { ids: [last] } }],
  );
  return { reasoning: grown(step.thought, n), text: step.text ?? "", calls };
}

/** The thinker's answer to the pause (what it is doing: plain prose, no call), and to the clean-up (no call). */
export const THINKER_PAUSE_ANSWER: Answer = {
  reasoning: "I am asked what I am working towards.",
  text: "I am reading the garden project's files and telling the speaker what they hold.",
  calls: [],
};
export const NOTHING: Answer = { reasoning: "Nothing to do here.", text: "done", calls: [] };

// -- the speaker ----------------------------------------------------------------------------------------------------------

/**
 * The speaker's own look around, made once, in its first turn that opens on the chat: where its shell starts and what
 * it can see there and in its home, a `read` of its `~/chat`, a note, then a `discuss` acknowledging the person's
 * message. Each step is the answer to the one before's result; what the run's files then show (where the shell started,
 * where the acknowledgement landed, each result in its element in the next request) is what the rehearsal is read for.
 */
const LOOK_AROUND: Readonly<Record<string, (seen: Seen) => Call>> = {
  shell: () => ({ name: "read", args: { path: "~/chat" } }),
  read: () => ({
    name: "note",
    args: { path: "~/notes/rehearsal.md", text: "The person asked what the project folder holds; forwarded." },
  }),
  note: (seen) => ({
    name: "discuss",
    args: { to: firstChatMessage(seen) ?? "", acknowledge: true },
  }),
};

/** The id of the first message of the chat in the request (undefined: none): drawn inside a `<chat>` element, or said on
 * the message itself (`in="chat"`). */
function firstChatMessage(seen: Seen): string | undefined {
  for (const one of seen.messages) {
    const chat = /<chat\b[\s\S]*?<\/chat>/.exec(one.text)?.[0];
    const id = (
      chat === undefined ? /<message id="([^"]+)" in="chat"/.exec(one.text) : /<message id="([^"]+)"/.exec(chat)
    )?.[1];
    if (id !== undefined) {
      return id;
    }
  }
  return undefined;
}

/**
 * The speaker: a turn opening with a person's chat message forwards it to the thinker (the first such turn also begins
 * its look around, `LOOK_AROUND`); one opening with a notification of things the thinker shared opens it; one opening
 * with any other message from the thinker replies to the chat with it; then `wait`. Read from the last message alone: a
 * tool result for a call other than `wait` is mid-turn (the look around's next step, else `wait`); otherwise it is a
 * turn's opening.
 */
export function speakerAnswer(seen: Seen): Answer {
  const last = seen.messages.at(-1);
  const callNames = new Map(
    seen.messages.flatMap((one) => one.calls.map((call, i) => [one.callIds[i] ?? "", call.name] as const)),
  );
  const answering = last?.role === "tool" && last.answers !== undefined ? callNames.get(last.answers) : undefined;
  if (answering !== undefined && answering !== "wait") {
    const next = LOOK_AROUND[answering]?.(seen);
    return next === undefined
      ? { reasoning: "Done for this turn.", text: "", calls: [{ name: "wait", args: {} }] }
      : { reasoning: "I look around my own space.", text: "", calls: [next] };
  }
  const opening = last?.text ?? "";
  const calls: Call[] = [];
  // (what arrives is drawn as `<notifications>`, each message saying its chat)
  if (/<chat\b/.test(opening) || /<message\b[^>]*\bin="chat"/.test(opening)) {
    calls.push({ name: "forward", args: {} });
    if (![...callNames.values()].includes("shell")) {
      calls.push({ name: "shell", args: { command: "pwd && ls -la && ls -la ~" } });
    }
  }
  const inner =
    /<internal_chat\b[\s\S]*?<\/internal_chat>/.exec(opening)?.[0] ??
    ([...opening.matchAll(/<message\b[^>]*\bin="internal_chat"[^>]*>[\s\S]*?<\/message>/g)]
      .map((one) => one[0])
      .join(" ") ||
      undefined);
  // (things the thinker shared open the turn as a notification, outside the chats: everything in it is opened, by
  // the notification's own id)
  const shared = [...opening.matchAll(/<notification id="(S\d+)"/g)].flatMap((one) => one[1] ?? []);
  if (shared.length > 0) {
    calls.push({ name: "open", args: { ids: shared } });
  } else if (inner !== undefined) {
    const said = inner
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 300);
    calls.push({ name: "reply", args: { text: `From the work so far: ${said}` } });
  }
  if (calls.length === 0) {
    calls.push({ name: "wait", args: {} });
  }
  return { reasoning: "I read what arrived and act on it.", text: "", calls };
}

// -- the other parts ------------------------------------------------------------------------------------------------------

/** A field of a JSON value, where it is an object holding it. */
export function at(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const fields: Record<string, unknown> = Object.fromEntries(Object.entries(value));
  return fields[key];
}

/** Every `handle="..."` (or `n="..."`) value in a text, in order, once each. */
function handlesIn(text: string, attribute = "handle"): string[] {
  return [...new Set([...text.matchAll(new RegExp(`${attribute}="([^"]+)"`, "g"))].map((match) => match[1] ?? ""))];
}

/** The text from the first of `marks` found on ("" where none is). */
function after(text: string, marks: readonly string[]): string {
  for (const mark of marks) {
    const found = text.indexOf(mark);
    if (found !== -1) {
      return text.slice(found);
    }
  }
  return "";
}

/** Whether the look has had an answer of ours already (a tool result follows one of our calls). */
const answeredOnce = (seen: Seen): boolean => seen.messages.some((one) => one.role === "tool");

/** The view a small read was shown: its first user message. */
const viewOf = (seen: Seen): string => seen.messages.find((one) => one.role === "user")?.text ?? "";

/** The other parts' answers: the simplest valid one for each step, then `done` once a round of ours was answered. */
export function othersAnswer(part: Part, seen: Seen, o: { cutFirst?: boolean } = {}): Answer {
  const view = viewOf(seen);
  const once = (calls: readonly Call[]): Answer =>
    answeredOnce(seen) ? NOTHING : { reasoning: `The ${part} step's answer.`, text: "", calls };
  switch (part) {
    case "cutter": {
      // the latest place marked, or the first (`cutFirst`, a switch of the stand-in's)
      const places = handlesIn(view, "n").map(Number).filter(Number.isFinite);
      const place = o.cutFirst === true && places.length > 0 ? Math.min(...places) : Math.max(0, ...places);
      return once(place > 0 ? [{ name: "cut", args: { place, why: "a natural pause after a finished check" } }] : []);
    }
    case "hold":
      // (the ids from the view: the tool's schema does not set them)
      return once(
        handlesIn(view, "id")
          .filter((id) => /^B\d+$/.test(id))
          .map((block) => ({
            name: "blocks_to_cut",
            args: { block, why: "finished work", now: "yes" },
          })),
      );
    case "record":
      // two jottings in prose (the jotting call has no tools)
      return {
        reasoning: "The record step's answer.",
        text: "Jottings:\n- The garden project's folder holds a README, a watering schedule and notes with open questions.\n- The garden is watered on Monday, Wednesday and Friday, as the schedule says.",
        calls: [],
      };
    case "filing": {
      // a `place` for each jotting line, its learned words the first few of the region's first working, resting on
      // the region's first source shown (an S handle), else its first call, else general knowledge (the heading left)
      const region = after(view, ["<learning_from "]);
      const shown = handlesIn(region);
      // the region's own memory, its id on `<learning_from>` (where every jotting resides), and the source it rests on
      const own = /<learning_from id="(M\d+)"/.exec(view)?.[1];
      const on =
        shown.find((handle) => /^S\d+$/.test(handle)) ??
        shown.find((handle) => /^T\d+$/.test(handle)) ??
        "general knowledge";
      const working = (/<working>([\s\S]*?)<\/working>/.exec(region)?.[1] ?? "")
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&amp;", "&");
      const learned = working.split(/\s+/).filter(Boolean).slice(0, 6).join(" ");
      const jotted = /<jotted>\n([\s\S]*?)\n<\/jotted>/.exec(view)?.[1] ?? "";
      const placed = jotted
        .split("\n")
        .filter((line) => line.startsWith("- "))
        .map((line) => ({
          jotting: line.slice(2),
          resides: [own, on].filter((one): one is string => one !== undefined && /^[MSTC]\d+$/.test(one)),
          began: learned,
          learned,
          ended: learned,
          rests_on: [{ on, words: [] }],
          about: [{ name: "garden project", kind: "project" }],
          kind: "",
        }));
      // (the flash way: the whole filing in one `file` call, no offshoot)
      return once(
        seen.tools.has("file")
          ? [{ name: "file", args: { offshoots: [], jottings: placed } }]
          : placed.map((args) => ({ name: "place", args })),
      );
    }
    case "check":
    case "reading-check":
      // every learning shown after the work or the source, by its key, held
      return once(
        handlesIn(after(view, ["<learnings>", "</source>"])).map((key) => ({
          name: "holds",
          args: { key, why: "what was read shows it" },
        })),
      );
    case "reading": {
      // (a reading names its source: first with an ordinary name and a reserved one, which is answered as
      // not kept; then put right, an opened file's kind given again, so the run carries a changed kind)
      const answers = seen.messages.filter((one) => one.role === "tool");
      // (and a line that copies the source's first words, whose place in the thinking is then read)
      const copied = (/<source[^>]*>([\s\S]*?)<\/source>/.exec(view)?.[1] ?? "")
        .split("\n")
        .map((line) => line.replace(/<[^>]*>/g, "").trim())
        .find((line) => line.split(" ").length > 2 && !line.includes("&"));
      const noted: readonly Call[] =
        copied === undefined
          ? []
          : [
              {
                name: "know",
                args: {
                  key: "first",
                  text: "The source opens with what it is about.",
                  rests_on: [{ on: "the source", words: [copied] }],
                  about: [{ name: "garden project", kind: "project" }],
                },
              },
            ];
      const description = (identified_by: Readonly<Record<string, string>>, also: readonly Call[] = []): Answer => ({
        reasoning: "The reading step's answer.",
        text: "",
        calls: [
          {
            name: "description",
            args: {
              what_it_is: "a small file in the garden project's folder",
              good_for: "knowing what the project holds",
              identified_by,
            },
          },
          ...also,
        ],
      });
      if (answers.length === 0) {
        return description({ project: "garden", day: "today" }, noted);
      }
      if (answers.length === 1 + noted.length && (answers[0]?.text ?? "").startsWith("Error: not kept")) {
        return description(
          view.includes('<source kind="file"') ? { project: "garden", kind: "garden file" } : { project: "garden" },
        );
      }
      return NOTHING;
    }
    case "link":
      return once(linkCalls(view));
    case "surfacing": {
      const handle = handlesIn(after(view, ["<learnings>"])).find((one) => /^R\d+$/.test(one));
      return once(handle === undefined ? [] : [{ name: "surface", args: { handle, why: "what the folder holds" } }]);
    }
    case "rate":
      return once(
        handlesIn(after(view, ["<surfaced>"]))
          .filter((one) => /^I\d+$/.test(one))
          .map((item) => ({
            name: "rate",
            args: { item, keep_coming_up: "definitely", why: "asked about often" },
          })),
      );
    case "reinforce-links":
      return once(groupingCalls(view));
    case "memory-summary":
      return once([
        { name: "summary", args: { text: "What the garden project's folder holds and what was checked in it." } },
        { name: "gist", args: { text: "The garden project's files." } },
        { name: "line", args: { text: "Garden project folder: README, schedule, notes." } },
        { name: "may_help_with", args: { needs: ["what files the garden project has", "when the garden is watered"] } },
      ]);
    case "memory-summary-flash":
      return once([
        {
          name: "summarise",
          args: {
            summary: "What the garden project's folder holds and what was checked in it.",
            gist: "The garden project's files.",
            line: "Garden project folder: README, schedule, notes.",
            may_help_with: ["what files the garden project has", "when the garden is watered"],
          },
        },
      ]);
    case "front-summary":
      return once([
        {
          name: "summary",
          args: { text: "I read the garden project's files, noted them and told the speaker what they hold." },
        },
      ]);
    case "speaker-summary":
      return once([
        {
          name: "summary",
          args: { text: "I forwarded the person's messages and replied with what the thinker found." },
        },
      ]);
    case "dreamer":
      return NOTHING;
    default:
      return NOTHING;
  }
}

// -- Link, Reinforce's links and the dreamer --------------------------------------------------------------------------------
//
// So that one rehearsal writes what the store holds beyond a plain region: Link's kinds to an entry, to a memory as
// a whole and to another of the region's learnings; Reinforce's groupings, one with entries and one with a memory; and,
// once asked (`/control {"dreamer": "act"}`), the dreamer's acts. Each reads its handles off the view it is sent, as a
// model would; nothing here reads the store.

/** The handles of a learning step's view, read off it: the learnings (R), and the memories (M) and entries (E) shown
 * before them. */
function linkView(view: string): { learnings: string[]; memories: string[]; entries: string[] } {
  const before = handlesIn(view.slice(0, Math.max(0, view.indexOf("<learnings>"))));
  return {
    learnings: handlesIn(after(view, ["<learnings>"])).filter((one) => /^R\d+$/.test(one)),
    memories: before.filter((one) => /^M\d+$/.test(one)),
    entries: before.filter((one) => /^E\d+$/.test(one)),
  };
}

/**
 * Link's calls, every kind the view gives it something for: the first learning `continues` the first memory, is
 * appended to the first entry, `echo`es the second, has `changed` the third and an `other` with no side; the second
 * learning is appended to the first, `settles` the first entry, `differs` from the second memory, is an `exception` to
 * the second entry and `changed_by` the last.
 */
function linkCalls(view: string): Call[] {
  const { learnings, memories, entries } = linkView(view);
  const [first, second] = learnings;
  const calls: Call[] = [];
  const link = (
    learning: string | undefined,
    to: string | undefined,
    as: string,
    why: string,
    more: Readonly<Record<string, string>> = {},
  ): void => {
    if (learning !== undefined && to !== undefined) {
      calls.push({ name: "link", args: { learning, to: to === "" ? [] : [to], why, as, ...more } });
    }
  };
  link(first, memories[0], "continues", "it goes on from what that memory holds");
  link(first, entries[0], "append", "it adds to what that entry says", { adds: "what the folder holds, in one line" });
  link(first, entries[1], "echo", "it says again what that entry says");
  link(first, entries[2], "changed", "it is how the folder stands now");
  link(first, "", "other", "nothing else here stands to it", { how: "it stands alone beside the rest" });
  link(second, first, "append", "the watering days belong with what the folder holds", {
    adds: "which days the garden is watered",
  });
  link(second, entries[0], "settles", "it answers when the garden is watered");
  link(second, memories[1], "differs", "the two give different accounts of the garden");
  link(second, entries[1], "exception", "the watering days are an exception to it", { general: "the other side" });
  link(second, entries.at(-1), "changed_by", "that entry is how it holds now");
  return calls;
}

/**
 * Reinforce's links: the first learning with a memory memory showed the work (the last of those that also came to
 * mind, else the last in `<memories>`: one the work had least to do with, so the grouping is a way to it that the
 * other links are not), making a grouping holding an entry and joining a memory; the second learning with the last
 * entry but one in `<memories>` (one Link links to no learning), making a grouping of entries; with neither shown, the
 * two learnings together.
 */
function groupingCalls(view: string): Call[] {
  const { learnings } = linkView(view);
  const shown = /<memories\b[\s\S]*?<\/memories>/.exec(view)?.[0] ?? "";
  const also = /<also_came_to_mind\b[\s\S]*?<\/also_came_to_mind>/.exec(shown)?.[0] ?? "";
  const memoryOf = (text: string): string | undefined =>
    handlesIn(text)
      .filter((one) => /^M\d+$/.test(one))
      .at(-1);
  const memory = memoryOf(also) ?? memoryOf(shown);
  const entries = handlesIn(shown).filter((one) => /^E\d+$/.test(one));
  const entry = entries.at(-2) ?? entries.at(-1);
  const [first, second] = learnings;
  const how = "later work on the garden's watering would be better off shown these together";
  const calls: Call[] = [];
  if (first !== undefined && memory !== undefined) {
    calls.push({ name: "link", args: { handles: [first, memory], how } });
  }
  if (second !== undefined && entry !== undefined) {
    calls.push({ name: "link", args: { handles: [second, entry], how } });
  }
  if (calls.length === 0 && first !== undefined && second !== undefined) {
    calls.push({ name: "link", args: { handles: [first, second], how } });
  }
  return calls;
}

/** One memory of the dreamer's area as read off it: its handle, its kind, and its own entries (not those added later)
 * with when each was learned (seconds; null where not said). */
type AreaMemory = Readonly<{
  handle: string;
  kind: string;
  name: string;
  entries: readonly { handle: string; at: number | null }[];
}>;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A view's date ("Mon 5 Jan 2026, 09:30:00") as seconds, read as UTC (only their order matters here). */
function dateOf(said: string): number | null {
  const m = /(\d{1,2}) ([A-Z][a-z]{2}) (\d{4}), (\d{2}):(\d{2})(?::(\d{2}))?/.exec(said);
  const month = MONTHS.indexOf(m?.[2] ?? "");
  if (m === null || month < 0) {
    return null;
  }
  return Date.UTC(Number(m[3]), month, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6] ?? "0")) / 1000;
}

/** The memories of a dreamer's area, in the order drawn. */
function areaMemories(view: string): AreaMemory[] {
  const out: AreaMemory[] = [];
  for (const match of view.matchAll(/<memory handle="(M\d+)"([^>]*?)(\/?)>/g)) {
    const open = match[2] ?? "";
    const from = (match.index ?? 0) + match[0].length;
    const body = match[3] === "/" ? "" : view.slice(from, Math.max(from, view.indexOf("</memory>", from)));
    const own = body.split("<added_later>")[0] ?? "";
    out.push({
      handle: match[1] ?? "",
      kind: /\bkind="([^"]*)"/.exec(open)?.[1] ?? "",
      name: /\bname="([^"]*)"/.exec(open)?.[1] ?? "",
      entries: [...own.matchAll(/<entry (?:handle|ref)="(E\d+)"([^>]*)>/g)].map((entry) => ({
        handle: entry[1] ?? "",
        at: dateOf(/learned_at="([^"]+)"/.exec(entry[2] ?? "")?.[1] ?? ""),
      })),
    });
  }
  return out;
}

/**
 * The last two regions side by side in the newest stretch that has two (nothing is between a `<stretch>`'s), or none;
 * in a view with no stretches, the two newest by their entries' dates. Their entries' dates alone, seconds apart in a
 * rehearsal, could pick two with a region between them.
 */
function newestTogether(view: string, experiences: readonly AreaMemory[]): AreaMemory[] {
  if (!view.includes("<stretch handles=")) {
    return experiences.slice(-2);
  }
  const pairs = [...view.matchAll(/<stretch handles="([^"]*)" start="([^"]*)"(?: end="([^"]*)")?/g)].flatMap((one) => {
    const regions = (one[1] ?? "").split(", ").map((handle) => experiences.find((each) => each.handle === handle));
    const at = dateOf(one[3] ?? one[2] ?? "") ?? 0;
    return regions.flatMap((second, k) => {
      const first = regions[k - 1];
      return first === undefined || second === undefined ? [] : [{ at, pair: [first, second] }];
    });
  });
  const newest = Math.max(...pairs.map((one) => one.at));
  return pairs.findLast((one) => one.at === newest)?.pair ?? [];
}

/** The names the dreamer's acts give the memories they make. */
const MADE_NAMES = [
  "the garden's open questions",
  "two stretches of garden work",
  "two stretches of garden work apart",
];

/** The dreamer's acts, in three looks (each an area's first request once acting is asked): how many there are. */
export const DREAMER_STAGES = 3;

/**
 * The dreamer's answer at `stage` (0 first), read off the area as a model would, or null where the area does not give
 * the stage what it needs (the stage waits for the next area):
 * - 0: an entry of the first memory that is no experience let fade, one of the second forgotten there, those two
 *   memories linked, a memory of its own made (kind "topic") with an entry of the last, and the two newest
 *   experiences next to each other (`newestTogether`) merged;
 * - 1: a memory of its own made with an entry, and merged with the second newest experience: a region merged with a
 *   memory that is no region, which makes a memory that is no region;
 * - 2: the second newest experience deleted.
 */
export function dreamerAnswer(seen: Seen, stage: number): Answer | null {
  if (answeredOnce(seen)) {
    return NOTHING;
  }
  const memories = areaMemories(viewOf(seen));
  // (a memory of the stand-in's own making, by its name, is not acted on again)
  const ours = new Set(MADE_NAMES);
  const experiences = memories
    .filter((one) => one.kind === "experience" && !ours.has(one.name))
    .filter((one) => one.entries[0] !== undefined && one.entries[0].at !== null)
    .toSorted((a, b) => (a.entries[0]?.at ?? 0) - (b.entries[0]?.at ?? 0));
  const others = memories.filter((one) => one.kind !== "experience");
  const why = "the stand-in's scripted act, to exercise the store";
  const act = (calls: Call[]): Answer => ({ reasoning: `The dreamer's acts, stage ${stage}.`, text: "", calls });
  if (stage === 0) {
    const holding = others.filter((one) => one.entries.length > 0);
    const [fade, forget] = holding;
    const last = holding.at(-1);
    // (the two newest, the newest among them: a look that merges away the region it started from must still leave its
    // mark, so the stand-in does exactly that)
    const newest = newestTogether(viewOf(seen), experiences);
    if (
      fade === undefined ||
      forget === undefined ||
      last === undefined ||
      newest.length < 2 ||
      experiences.length < 3
    ) {
      return null;
    }
    const lastEntry = last.entries.at(-1)?.handle ?? "";
    return act([
      {
        name: "fade_entry",
        args: { handle: fade.entries[0]?.handle ?? "", handle_in: fade.handle, how_far: "none", why },
      },
      {
        name: "fade_entry",
        args: { handle: forget.entries[0]?.handle ?? "", handle_in: forget.handle, how_far: "forgotten", why },
      },
      { name: "link", args: { handle_from: fade.handle, handle_to: forget.handle, why } },
      {
        name: "create_memory",
        args: {
          handle_new: "N1",
          name: "the garden's open questions",
          kind: "topic",
          about: "What is still open about the garden project.",
          handles: [lastEntry],
          why,
        },
      },
      {
        name: "merge_memories",
        args: {
          handles: newest.map((one) => one.handle),
          name: "two stretches of garden work",
          kind: "experience",
          about: "Two stretches of work on the garden project, one after the other.",
          why,
        },
      },
    ]);
  }
  // (a memory merged away or deleted while the view the thinker has shows it must not keep the next region's learning
  // from being written; whether a later stage's region is in that view is a matter of timing)
  const secondNewest = experiences.at(-2);
  if (stage === 1) {
    const holding = others.find((one) => one.entries.length > 0);
    if (secondNewest === undefined || holding === undefined || experiences.length < 3) {
      return null;
    }
    return act([
      {
        name: "create_memory",
        args: {
          handle_new: "N1",
          name: MADE_NAMES[0],
          kind: "topic",
          about: "What is still open about the garden project.",
          handles: [holding.entries[0]?.handle ?? ""],
          why,
        },
      },
      {
        name: "merge_memories",
        args: {
          handles: [secondNewest.handle, "N1"],
          name: MADE_NAMES[2],
          kind: "topic",
          about: "A stretch of work on the garden project, with what is still open about it.",
          why,
        },
      },
    ]);
  }
  if (stage === 2) {
    if (secondNewest === undefined || experiences.length < 3) {
      return null;
    }
    return act([{ name: "delete_memory", args: { handle: secondNewest.handle, why } }]);
  }
  return NOTHING;
}

/** How the stand-in's dreamer answers the question at an area's end: a proposal (handles and prose, in
 * a code fence, as models often write JSON), or a reply that is no proposal and not `done`. Otherwise it says `done`. */
export const DREAMER_ANSWERS = ["propose", "unreadable"] as const;
export type DreamerAnswer = (typeof DREAMER_ANSWERS)[number];

/** The text of the unreadable answer, by which the rehearsal finds it on the record. */
export const DREAMER_UNREADABLE = "I would want to see more of what is held about the hose.";

/**
 * The dreamer's answer to the question for a proposal, where the request's last message is that question: `propose`,
 * the area's first memory with prose; `unreadable`, plain words with no JSON. Null where it is not that question, or
 * the area shows no memory.
 */
export function dreamerProposes(seen: Seen, how: DreamerAnswer): Answer | null {
  const last = seen.messages.at(-1);
  const first = areaMemories(viewOf(seen))[0];
  if (last?.role !== "user" || !last.text.includes(DREAMER_NEXT) || first === undefined) {
    return null;
  }
  const proposal = JSON.stringify({ handles: [first.handle], towards: "the garden's watering days and the hose" });
  return {
    reasoning: "The stand-in's answer to the question for a proposal.",
    text: how === "propose" ? `\`\`\`json\n${proposal}\n\`\`\`` : DREAMER_UNREADABLE,
    calls: [],
  };
}
