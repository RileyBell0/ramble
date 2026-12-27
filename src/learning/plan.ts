/**
 * What learning a region comes to, as plain data: everything the steps decided, settled into the rows to
 * write. Making it is where every decision is made; writing it makes none.
 */

/** A memory to make. `experience`: it is a region's, with the blocks the region is made of and when it began and
 * ended. `sourceKey`: it is a source's, and this is how the source is found again when it is met again. */
export type NewMemory = Readonly<{
  id: string;
  visible: boolean;
  experience: Readonly<{
    number: number;
    started: Temporal.Instant;
    ended: Temporal.Instant | null;
  }> | null;
  sourceKey: string | null;
  attributes: Readonly<Record<string, string>>;
  /** a summary it is made with (a grouping's: why its things go together); null: none yet */
  summary: string | null;
  createdBy: string;
}>;

/** An entry to make. */
export type NewEntry = Readonly<{
  id: string;
  words: string;
  learnedAt: Temporal.Instant;
  attributes: Readonly<Record<string, string>>;
  fromGeneralKnowledge: boolean;
  /** the things it is about, by the names the model gave them */
  about: readonly Named[];
  createdBy: string;
}>;

/** A thing named, with a word for what kind of thing it is ("": none given). */
export type Named = Readonly<{ name: string; kind: string }>;

/** One end of a link: an entry or a memory, by its id. */
export type End = Readonly<{ entry: string }> | Readonly<{ memory: string }>;

/** A link to make, from one thing to another: an entry's place in a memory, a tie, a citation, where it was learned.
 * All one shape. `original`: for a place, the entry is one the memory began with. `attributes`: what the link carries
 * (a citation's quoted words). */
export type NewLink = Readonly<{
  from: End;
  kind: string;
  to: End;
  createdBy: string;
  original?: boolean;
  attributes?: Readonly<Record<string, unknown>>;
}>;

/** A memory's summary to set, made from the memory as the plan leaves it: the summary, what it may help with, its gist
 * and its one line; `from`, the hash of what the summary was made from, so it stands while the memory would be sent
 * the same again; `vectors`, the summary's two parts and the memory's whole text as the embedder read them (null: no
 * embedder). */
export type NewSummary = Readonly<{
  memory: string;
  summary: string;
  mayHelpWith: string;
  gist: string;
  line: string;
  from: string;
  vectors: Readonly<{
    model: string;
    summary: readonly number[];
    mayHelpWith: readonly number[];
    whole: readonly number[];
  }> | null;
}>;

/** The plan: the three things a region's learning writes, in the order they are written; `smells`, what its smells
 * are made from; and `repeats`, each entry already in memory that the region's work said again, once for each time,
 * which is counted on that entry. */
export type Plan = Readonly<{
  memories: readonly NewMemory[];
  entries: readonly NewEntry[];
  links: readonly NewLink[];
  repeats: readonly string[];
  smells: Smells;
}>;

/** What the region's smells are made from (`smells.ts`): the region's own memory; its own entries, each with where in
 * the region's working it came up (a byte of that text; null: not placed); what Reinforce found the work kept and
 * what it linked; the memories of the sources the region met; and
 * each line of a source's first look written here, with the words of the source it copied, which stand in the region too. */
export type Smells = Readonly<{
  region: string;
  learned: readonly Readonly<{ entry: string; at: number | null }>[];
  kept: readonly End[];
  linked: readonly End[];
  met: readonly string[];
  looked: readonly Copied[];
}>;

/** An entry that copied words of a source, each run of them by itself. */
export type Copied = Readonly<{ entry: string; words: readonly string[] }>;
