import type { ToolCall } from "../model.ts";

// the thinker's context, the parts that are shown: the time said at the start, the first memory block, the sources,
// the recent history (each if there is one), then the blocks of work
export type Context = {
  // what now was when the reasoning in view began: when the first of `blocks` started. Later than the end of the
  // newest region in the recent history
  at: Temporal.Instant;
  // the reserved/held IDs for each type of ID we do this for. message IDs are
  // handled seperately, we receive them with ids already attached
  ids: {
    memories: Map<string, number>; // a memory's database id, to the number it is shown by (drawn "M3")
    entries: Map<string, number>; // an entry's, to its number ("E4")
    sources: Set<number>;
  };
  // the background memories, read first: a view whose place in the thinking has left, kept while work done with it is
  // still here, with when it was drawn. Null: the oldest view among the blocks is read first, if there is one
  memories: { at: Temporal.Instant; memories: MemoryChunk[] } | null;
  sources: Source[];
  recent: Stretch;
  frontSummary: string | null; // the summary of the region last cut; null where nothing has been cut
  blocks: Block[];
};

export type Block =
  | { kind: "reasoning"; text: string }
  | { kind: "text"; text: string }
  // a call as the model made it. `unreadable`: what was wrong, where it could not be read; it is answered with that and
  // never run, and goes back to the model in its own words (`raw`)
  | ({ kind: "call" } & ToolCall)
  // a call's result. `recalled`: the memories it brought back, where it is a `recall`'s: drawn inside the result,
  // after its text (null: it brought none back, as any other tool's)
  // `parts`: its text in parts, where it gave several things at once (messages opened), each with the one of
  // `recalled` that is drawn before it (by its place there; null: none). Null: its text, then what it brought back
  | ({
      kind: "result";
      callId: string;
      recalled: MemoryChunk[] | null;
      parts: { text: string; memory: number | null }[] | null;
    } & Source)
  // memories brought where they came. at: when this view was drawn. `unasked`: nothing asked for it (a small look),
  // so while every memory in it is one something above already gives, unchanged, it is held here and not drawn
  // `atCut`: a big view, made at a cut or added between cuts
  | { kind: "view"; at: Temporal.Instant; memories: MemoryChunk[]; unasked: boolean; atCut: boolean }
  | { kind: "notifications"; of: Notification[] };

// word that a message has arrived: its number (drawn "C7"), which chat it is in, who it is from, when it was sent,
// how its text starts (`partial`: there is more of it), and whether the thinker has opened it. Opening it brings the
// message itself, as a call's result. `acknowledges`: it is a thumbs up and no message, on the message with this
// number, said with its chat, who gave it and when
export type Notification = {
  id: number;
  acknowledges: number | null;
  in: "chat" | "internal_chat";
  from: string;
  sent: Temporal.Instant;
  start: string;
  partial: boolean;
  opened: boolean;
  // the message it replies to, by that message's number, said where the whole of it is shown
  to?: number | null;
};

// a message opened: what its notification said of it, with its whole text, the message it points at if it points at
// one (by that message's number), and the speaker's suggestion of what to recall if it made one
export type OpenedMessage = Omit<Notification, "acknowledges" | "start" | "partial" | "opened" | "to"> & {
  text: string;
  to: number | null;
  recall: string | null;
};

// something brought into the context: its number (drawn "S5"), what it is (a file, what a tool
// gave, or a message that was opened; null: a call's result that brought nothing to keep, shown as its text alone),
// its attributes (a file's path; a result's tool and
// arguments), when it was opened, its text, a memory beside it if it has one, and whether the thinker has dismissed it
export type Source = {
  id: number;
  is: "file" | "result" | "message" | null;
  attrs: Record<string, string>;
  at: Temporal.Instant; // when the file was opened, the tool ran, or the message was sent
  text: string;
  beside: Memory | null;
  dismissed: boolean;
};

// what a view holds, in order: a memory, a stretch of regions, or a cluster of either that belong together
export type MemoryChunk = Memory | Stretch | Cluster;

export type Cluster = { cluster: (Memory | Stretch)[] };

export type Memory = {
  databaseId: string;
  attrs: Record<string, string>; // kind, path, name, about, etc
  // how much of it is shown: all its entries, its summary, its gist, or its line alone (one of the memories that
  // also came to mind, listed at the end of a view)
  level: "whole" | "summary" | "gist" | "line";
  summaries: {
    summary: string;
    gist: string;
    line: string;
  };
  // its ties as a whole, by the name each is said by on the memory: corrected_by: [{ entry: "xyz1" }]
  ties: Partial<Record<TieName, SortedEnds>>;
  // what it holds, in the order drawn: what a source's first look noted (and when that look was), its entries, and
  // (a region's) those added to it after the region was learned
  firstLook: { read: Temporal.Instant; entries: Entry[] } | null;
  entries: Entry[];
  addedLater: Entry[];
  // an experience's shown by its summary or gist, which stands by itself and not in a stretch: when it began and ended
  when?: { started: Temporal.Instant; ended: Temporal.Instant };
};

// a memory with everything the store holds of it; a place that shows it adds the level it shows it at
export type StoredMemory = Omit<Memory, "level" | "when">;

// experiences shown whole that follow one another, in time order (an older chat's save may have
// some shown by less)
export type Stretch = (Memory & { started: Temporal.Instant; ended: Temporal.Instant })[];

// every name a tie is drawn by. A tie is said by the thing it was done to (`corrected_by`), never by the one that did
// it (`corrects`): that one stands as it is. `differs` is the same from both ends. Two are said from the doing end
// too, because that entry cannot be read without the other: what it carries on, what it is an exception to. The last
// three are only ever given to the dreamer, which acts on them: an entry filed onto another, and its own links
// between memories
export type TieName =
  | "changed_by"
  | "corrected_by"
  | "settled_by"
  | "exception_in"
  | "continued_by"
  | "linked_from"
  | "differs"
  | "continues"
  | "exception_to"
  | "adds_to"
  | "added_to_by"
  | "linked_to";

// what is at the other end of a tie, by its database id: another entry, or a memory as a whole. A tie names it by
// its number whether or not it is in view, so the context reserves a number for it either way
export type TieEnd = { entry: string } | { memory: string };

// the ends of one kind of tie, in a fixed order, so the same ties are always the same list. The mark on the type
// means a plain list is not one: the only way to make one is `sortedEnds` (`util.ts`)
export type SortedEnds = readonly TieEnd[] & { readonly __sorted: true };

export type Entry = {
  databaseId: string;
  learnedAt: Temporal.Instant; // when it was learned: every entry has one
  attrs: Record<string, string>; // what the store keeps as its attributes: kind, and any other
  // what it rests on: the entries and memories it cites, in the order cited, and whether it also rests on what it
  // knew already (general knowledge: nothing in the store to cite)
  from: TieEnd[];
  fromGeneralKnowledge: boolean;
  // its ties, by the name each is said by at this entry, each name with what is at the other end:
  // corrected_by: [{ entry: "xyz1" }], differs: [{ entry: "xyz4" }, { memory: "abc7" }]
  ties: Partial<Record<TieName, SortedEnds>>;
  text: string;
};

// how a reader is shown it
export type Config = {
  idName: "id" | "handle"; // what the attribute naming a memory or an entry is called
  apart: boolean; // inside a run of regions, keep each region's <memory> apart (else its entries flat)
  everyLearnedAt: boolean; // say when every entry was learned (else once for a run of entries learned together)
  callHandles: boolean; // name each of the thinker's calls ("T1", in order), for a reader that may point at one
};

// the memory-showing parts of a context, ready to draw
export type Prepared = {
  memories: { at: Temporal.Instant; memories: PreparedMemoryChunk[] } | null;
  sources: PreparedSource[];
  recent: PreparedStretch;
  blocks: PreparedBlock[];
};

export type PreparedMemoryChunk = PreparedMemory | PreparedStretch | PreparedCluster;

export type PreparedCluster = { cluster: (PreparedMemory | PreparedStretch)[] };

// what is needed to draw a memory: its number (drawn "M4"), whether it is a pointer (in view above, so only what has
// changed in it since), its attributes, the level it is drawn at, and what goes inside it: its words at that level,
// or its entries, or nothing. Under a pointer, also the entries no longer in it.
export type PreparedMemory = {
  id: number;
  pointer: boolean;
  attrs: Record<string, string>;
  level: "whole" | "summary" | "gist" | "line";
  content: string | (PreparedEntry | PreparedGroup)[] | null;
  removed: number[];
};

export type PreparedSource = Omit<Source, "beside"> & { beside: PreparedMemory | null };

// a block as it was, but for a view's memories, the memories a result brought back and the memory beside a result,
// which are ready to draw
export type PreparedBlock =
  | Exclude<Block, { kind: "view" } | { kind: "result" }>
  | { kind: "view"; at: Temporal.Instant; memories: PreparedMemoryChunk[]; unasked: boolean; atCut: boolean }
  | PreparedResult;

export type PreparedResult = {
  kind: "result";
  callId: string;
  recalled: PreparedMemoryChunk[] | null;
  parts: { text: string; memory: number | null }[] | null;
} & PreparedSource;

export type PreparedStretch = {
  attrs: Record<string, string>; // when it began and ended, in words
  memories: PreparedMemory[];
};

// some of a memory's entries drawn together in a tag of their own: a source's first look, a region's added later
export type PreparedGroup = { group: string; attrs: Record<string, string>; entries: PreparedEntry[] };

// what is needed to draw an entry: its number (drawn "E12"), whether it is a pointer (in view above, unchanged), its
// attributes in the order they are drawn (its own, when it was learned, and each tie it says naming its other
// end), and its text (none under a pointer)
export type PreparedEntry = {
  id: number;
  pointer: boolean;
  attrs: Record<string, string>;
  text: string | null;
};

// a message as a driver takes it
export type Message =
  | { role: "system"; content: string }
  | {
      role: "assistant";
      content: string;
      reasoning: string | null;
      calls: ToolCall[];
    }
  | { role: "tool"; callId: string; content: string };

// what has been seen so far: the most recent version of each memory (at the level it stands at) and of each entry;
// and the context's reserved ids
export type Seen = {
  memories: Map<string, Memory>;
  entries: Map<string, Entry>;
  ids: Context["ids"];
};
