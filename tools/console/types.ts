/** What the server sends the page. */

export type ChatState = "going" | "paused" | "failed" | "new";

/** A chat, as the sidebar lists it. */
export type Chat = {
  id: string;
  name: string;
  folder: string;
  /** its models are the stand-in's: made-up answers, and no spend */
  standIn: boolean;
  state: ChatState;
  /** why it stopped, or what failed */
  why: string | null;
  zone: string;
  /** what it has spent on OpenRouter, in dollars, and on Claude, which is a budget of its own */
  usd: number;
  claudeUsd: number;
  /** when it last moved, in seconds */
  moved: number;
  /** it was started by this console, and so can be paused here */
  ours: boolean;
  /** a pause is asked, and what is under way is being let finish */
  pausing: boolean;
  /** a new view was asked for, and is not made yet */
  viewAsked: boolean;
  /** the chat whose memory it began from a copy of, by its name */
  from: string | null;
  /** the speaker and the thinker have a chat of their own: it has a speaker, or had one */
  internal: boolean;
  /** kept at the top of the list */
  pinned: boolean;
  /** the name its harness goes by in a chat it shares, and each other harness there (null: it shares none) */
  shared: { name: string; with: { id: string; name: string }[] } | null;
};

/** A message of the chat, or between the speaker and the thinker (`in`). */
export type Message = {
  id: string;
  cid?: string;
  in?: "chat" | "internal_chat";
  from: string;
  at: number;
  kind: string;
  text?: string;
  to?: string;
  toCid?: string;
  /** one of the chat's that the speaker passed on to the thinker: that message, and who had said it */
  passedOn?: { id: string; from: string; at: number };
  /** things the thinker shared, each with why */
  shared?: { things: { cid: string; text: string; part: { kind: string; note: string } }[] };
};

export type Details = Record<string, unknown>;

/** A thing the harness did, as its log has it. */
export type Doing = {
  id: number;
  within: number | null;
  who: string;
  what: string;
  began: number;
  ended: number | null;
  how: string | null;
  error: string | null;
  details: Details;
};
export type Happened = { id: number; within: number | null; who: string; what: string; at: number; details: Details };
export type Call = {
  id: number;
  within: number | null;
  part: string;
  began: number;
  ended: number | null;
  how: string | null;
  error: string | null;
  model: string | null;
  host: string | null;
  tokens_in: number | null;
  cache_read: number | null;
  cache_write: number | null;
  tokens_out: number | null;
  reasoning: number | null;
  usd: number | null;
  details: Details;
};
export type LogPage = { doing: Doing[]; happened: Happened[]; calls: Call[]; more: boolean };

/** What is said of a run in a list of them: when, how it ended, and what its calls cost. */
type Ran = Pick<Doing, "id" | "began" | "ended" | "how" | "error"> & { usd: number };
/** A region learned: each step of it, what it wrote (null: nothing yet), and its summary for the front. */
export type LearnRun = Ran & {
  region: number;
  steps: Pick<Doing, "id" | "what" | "began" | "ended">[];
  wrote: { entries: number; links: number; memories: number } | null;
  front: number | null;
};
/** A first look at something met. `known`: the memory had it already, or it was empty, so it was not read. */
export type FirstLookRow = Ran & { kind: string; name: string; whatItIs: string; notes: number; known: boolean };
/** A look of the dreamer's, with each area it went over. `did`: how many of each kind of change. */
/** `followUp`: a further pass one of its looks proposed, made apart. */
export type DreamLook = Ran & { followUp: boolean; regions: number | null; areas: DreamArea[] };
export type DreamArea = Omit<Ran, "usd"> & {
  area: number;
  memories: number;
  tokens: number;
  did: Record<string, number>;
  notDone: number;
};
/** What is still to be done, from the chat's own save. */
export type Queue = {
  /** the regions not yet learned, oldest first, and what each waits for (null: it is being learned) */
  regions: { region: number; waits: string | null }[];
  /** the things met whose first look has not finished */
  looks: { kind: string; name: string }[];
  /** the regions settled since the dreamer last looked, and how many begin a look */
  dreamer: { settled: number; every: number } | null;
  /** messages not yet taken in */
  messages: { thinker: number; speaker: number };
  /** pieces of the thinking put away at cuts */
  left: number;
};
/** The thinking still in the thinker's context, cut up. Sizes are in characters, as the harness counts them: a file or
 * other source held apart counts as its name alone. */
export type Divided = {
  /** the thinker's newest call, which is what this is close to */
  call: number | null;
  regions: {
    region: number;
    state: "learned" | "being learned" | "waiting";
    waits: string | null;
    /** a cut made now would keep it */
    kept: boolean;
    /** its learning, in the log */
    run: number | null;
    size: number;
    begins: string;
  }[];
  /** what is after the last region */
  open: { size: number; begins: string };
  /** how much could leave at a cut now, and how much begins one */
  could: number;
  needed: number;
  /** how much work there is since the last big view, and how much brings another */
  since: number;
  every: number;
};
/** By a number a model was shown (M14, E532), the memory to open for it; for an entry, one that holds it. */
export type Numbered = Record<string, { memory: string; entry: string | null }>;
/** Something under way, or the last thing done: `of`, which one it is. */
export type Now = Span & { of: string };
export type Status = {
  going: Now[];
  /** the last thing each part finished, but for a rest or a wait */
  last: Now[];
  /** the size of the last request of the thinker's and of the speaker's, in tokens */
  context: { part: string; tokens: number }[];
  calls: Pick<Call, "id" | "part" | "model" | "began">[];
  /** what went wrong in the last half hour it worked, the newest first */
  troubles: { at: number; part: string; what: string; call: number | null }[];
  queue: Queue | null;
};

/** A time memory was chosen for the thinker, and how many it brought. */
export type Look = { id: number; what: string; began: number; ended: number | null; came: number };
/** The memories the thinker had in front of it in one request, each with whether a look began from it. */
export type InView = { began: number; memories: string[]; starts: string[] };
/** One bar of the timeline. */
export type Span = Pick<Doing, "id" | "within" | "who" | "what" | "began" | "ended" | "how">;
/** What one part's calls came to. */
export type Spent = {
  part: string;
  calls: number;
  failed: number;
  usd: number;
  claudeUsd: number;
  tokens_in: number;
  cache_read: number;
  tokens_out: number;
  seconds: number;
};

export type MemoryRow = {
  id: string;
  title: string;
  kind: string;
  line: string;
  entries: number;
  created: number;
  visible: boolean;
};
/** A thing on the map. `source`: a memory of something met (a file, a message, a result). */
export type GraphNode = {
  id: string;
  is: "memory" | "entry";
  kind: string;
  title: string;
  source: boolean;
};
export type GraphLink = { id: string; from: string; to: string; kind: string };

/** A tie's other end. `memory`: the one to open for it, which for an entry is one it is in. */
export type End = { id: string; title: string; memory: string | null };
export type EntryShown = {
  id: string;
  text: string;
  attrs: Record<string, string>;
  learned: number;
  from: End[];
  ties: Record<string, End[]>;
};
export type MemoryShown = {
  id: string;
  title: string;
  attrs: Record<string, string>;
  summary: string;
  gist: string;
  line: string;
  ties: Record<string, End[]>;
  firstLook: EntryShown[];
  entries: EntryShown[];
  addedLater: EntryShown[];
  history: { at: number; kind: string; actor: string; entry: string | null; note: Details }[];
};
/** A time the store was written to: a region learned, or a landing of the dreamer's. */
export type Step = { id: number; kind: string; at: number; region: number | null };

type ModelAt = { model: string; effort: string };
/** What a chat runs on. */
export type Settings = {
  folder: string;
  folders: string[];
  thinker: ModelAt;
  /** `onPlan`: asked through Claude Code, on the plan it is signed in to, in place of the API */
  speaker: (ModelAt & { onPlan: boolean }) | null;
  /** the steps that may be on a Claude model; null: that step is on the others' */
  claude: Record<"first look" | "memory summaries" | "dreamer", ModelAt | null>;
  others: string;
  standIn: boolean;
};
/** What a start or a carry-on would run, in the words it is confirmed in; `fault`: why it may not. */
export type Plan = { words: string; fault: string | null };
export type Choices = {
  claude: string[];
  efforts: string[];
  thinkers: string[];
  thinkerEfforts: string[];
  others: string[];
  /** the builds learning's note-taking and filing may be on, the newest first: the thinker's own where it is on one */
  notes: string[];
  /** what a speaker is on when one is switched on */
  speaker: NonNullable<Settings["speaker"]>;
  defaults: Settings;
};

/** A thing on the map through time: the step it came at and the one it went at (null: it is there now), each by its place
 * in the list of steps. */
export type Through = { came: number; went: number | null };
export type History = { nodes: (GraphNode & Through)[]; links: (GraphLink & Through)[] };

// -- the files in a side's container ---------------------------------------------------------------------------------

export type Side = "thinker" | "speaker";
export type FileRow = {
  name: string;
  path: string;
  folder: boolean;
  size: number;
  /** when it last changed, in seconds */
  changed: number;
  /** it is a file of this machine, mounted there, and so outlives the container */
  mounted: boolean;
};
/** One folder. `state`: the container's own; one stopped shows only what is mounted from this machine. */
export type Folder = {
  state: "running" | "stopped" | "gone";
  home: string;
  mounts: { at: string; from: string }[];
  files: FileRow[];
};
export type FileShown = { path: string; size: number; changed: number; text: string | null; why: string | null };
/** A file a side wrote with one of its tools. (What a shell command wrote is not known.) */
export type Wrote = { step: number; who: Side; tool: string; path: string; at: number };

/** How much of what a call was sent is of each kind, in characters, by the kind (`sent-parts.ts`). */
export type Shares = { kind: string; size: number }[];
