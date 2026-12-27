-- THE STORE. Three tables are the whole network, and beside them is the machinery that is not the network. There is one
-- place for each thing and one way to draw a link.
--
--   memories   what is displayed: a collection of the entries residing in it, in time order. A file, a message, a
--              search, a command, a learned region: each is a memory, told apart by its attributes. A memory that is
--              not `visible` is one in every way but that it is never drawn (Reinforce's groupings).
--   entries    a statement that stands by itself: its words, when it was learned.
--   links      what joins any entry or memory to any other.
--
-- Three things attach to a row of any of them:
--   fields      bookkeeping the code owns, the fixed columns below. Some are drawn; no model sets or changes one.
--   attributes  an open set of names and values on the row (JSON), drawn as XML attributes: a memory's kind, name and
--               path, an entry's kind. Mostly set by a model; the dreamer may change them. Code may write one first
--               (a file's path as it is opened), which gives it no standing afterwards.
--   (attributes worked out as a view is drawn, such as `continues="M5"`, come from the links and are never stored)
--
-- A learned region is its memory (attribute kind "experience"): wherever a table below says `region`, it is that
-- memory's id.

PRAGMA user_version = 40;

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS memories (
    id          TEXT PRIMARY KEY,
    created_at  REAL NOT NULL,
    created_by  TEXT NOT NULL,
    attributes  TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(attributes)),
    -- Whether it is ever displayed. A memory not visible is still a memory in every other way: entries reside in it,
    -- links reach it, the curator may walk through it (at no step) and notice it; it is never drawn to the thinker.
    -- Reinforce's groups are such memories (kind "grouping", the written reason their summary), and the dreamer may
    -- make one visible or give it another kind. No default: whoever makes a memory says.
    visible     INTEGER NOT NULL CHECK (visible IN (0, 1)),
    -- The memory's summary: neither attributes nor entries but what is kept on the memory, a column each ('' none yet).
    summary_holds TEXT NOT NULL DEFAULT '',           -- what stays of what it holds, as it now stands
    summary_helps TEXT NOT NULL DEFAULT '',           -- what it may help with
    summary_gist  TEXT NOT NULL DEFAULT '',           -- the general gist of the summary
    summary_line  TEXT NOT NULL DEFAULT '',           -- that gist in one line
    -- How the code finds the memory again: what brought its source, as the code met it (an opened file's path, a
    -- message's id, a call as made). A field, never drawn and never a model's to change, so a memory's kind, path and
    -- name stay free to be changed and the same call made again still comes back to it. Null: none (an experience).
    met_as      TEXT,
    -- Whether it is an experience's memory: the memory of a region of the thinker's work, as it was learned. The one
    -- kind of memory the code treats as its own: experiences stand in one sequence, each beside the next, and only an
    -- experience's memory has originals (`links.original`). A field, never an attribute: no model sets or changes it.
    -- No default: whoever makes a memory says.
    experience  INTEGER NOT NULL CHECK (experience IN (0, 1)),
    -- An experience's own facts (a learned region's memory; null on any other): fields, not attributes.
    region_number INTEGER,                            -- which region it is, counted as they are drawn: 1, 2, 3
    started_at  REAL,                                 -- when the thinker began the region
    finished_at REAL,                                 -- and when it finished it
    -- The message the summary was made from, as its sha256 ('' none known): a summary stands while the memory would
    -- be sent the same message (`learning/summarise.ts`). 'changed since': the dreamer has changed the memory, and its
    -- look makes the summary again as it ends.
    summary_from TEXT NOT NULL DEFAULT '',
    -- When a dreamer's look last gave the memory whole (null: none has), the look's time (`dreamer/looked-over.ts`).
    looked_at   REAL
);

CREATE TABLE IF NOT EXISTS entries (
    id          TEXT PRIMARY KEY,
    words       TEXT NOT NULL,
    learned_at  REAL NOT NULL,                        -- a memory's entries are drawn in this order
    created_by  TEXT NOT NULL,
    attributes  TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(attributes))
);

-- A link, between any two of them. `directed` 1: it runs from its `from` to its `to`; 0: it has no direction.
-- `residence` 1: the entry at one end appears inside the memory at the other when that memory is drawn (so one end is
-- an entry and the other a memory). `walkable` 1: the curator may follow it, either way, to find memories.
-- `drawn` 1: the thinker is shown it, as an attribute on an entry already on the page; it brings nothing onto the page.
-- Never deleted: a link taken away is forgotten (`forgetting`), and then shows up nowhere, so
-- there is one way for a link to be gone.
-- None of the four has a default: the code that writes a link says each, so none is so by forgetting.
CREATE TABLE IF NOT EXISTS links (
    id          TEXT PRIMARY KEY,
    from_is     TEXT NOT NULL CHECK (from_is IN ('entry', 'memory')),
    from_id     TEXT NOT NULL,
    to_is       TEXT NOT NULL CHECK (to_is IN ('entry', 'memory')),
    to_id       TEXT NOT NULL,
    -- What the link is, in the words its `from` end says it by: a tie is stored the way it is said, running from the
    -- thing that says it (an entry `corrected_by` another runs from the one corrected).
    kind        TEXT NOT NULL,
    directed    INTEGER NOT NULL CHECK (directed IN (0, 1)),
    residence   INTEGER NOT NULL CHECK (residence IN (0, 1)),
    walkable    INTEGER NOT NULL CHECK (walkable IN (0, 1)),
    drawn       INTEGER NOT NULL CHECK (drawn IN (0, 1)),
    created_at  REAL NOT NULL,
    created_by  TEXT NOT NULL,
    attributes  TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(attributes)),
    -- A residence link's: 1 where the entry is an original of the memory, one of those it began with; 0 where it
    -- came to it later. In a source's memory the originals are its first look, drawn apart as that; in an
    -- experience's memory they are what was learned at the time, and what came later is drawn apart as added later.
    -- Said as the link is written.
    original    INTEGER NOT NULL DEFAULT 0 CHECK (original IN (0, 1)),
    -- Who still sees the link. Null: everyone; the link stands. 0: no one; it was taken
    -- away. Above 0, for an entry's place in a memory: the dreamer alone, which forgot the entry there; each of the
    -- dreamer's looks at the memory with nothing done to the entry counts it down, to 0. Every reader asks this and
    -- nothing else.
    forgetting  INTEGER,
    CHECK (from_id <> to_id),
    CHECK (residence = 0 OR from_is <> to_is)
);

-- A link by either end: every walk and every drawing reads by one end.
CREATE INDEX IF NOT EXISTS idx_links_from ON links(from_id, kind);
CREATE INDEX IF NOT EXISTS idx_links_to ON links(to_id, kind);
-- The entries residing in a memory, and the memories an entry resides in.
CREATE INDEX IF NOT EXISTS idx_links_residence_from ON links(from_id) WHERE residence = 1;
CREATE INDEX IF NOT EXISTS idx_links_residence_to ON links(to_id) WHERE residence = 1;
-- The entries marked a repeat of an entry, in the memory they share with it.
CREATE INDEX IF NOT EXISTS idx_links_repeat_of ON links(json_extract(attributes, '$.repeat_of'))
    WHERE residence = 1 AND json_extract(attributes, '$.repeat_of') IS NOT NULL;
-- The regions in the store's one sequence, and by when each began.
CREATE INDEX IF NOT EXISTS idx_memories_region_number ON memories(region_number);
CREATE INDEX IF NOT EXISTS idx_memories_started ON memories(started_at) WHERE experience = 1;
-- A memory found again by what brought its source.
CREATE INDEX IF NOT EXISTS idx_memories_met_as ON memories(met_as) WHERE met_as IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_entries_learned ON entries(learned_at);


-- ---------------------------------------------------------------------------------------------------------------------
-- THE MACHINERY: not the network. Each row names a memory or an entry by id; none is a link, none is drawn.

-- A sniff: one smell taken of the thinking, a row with an id of its own. It
-- is of a stretch of the thinking (a region's: `within` null) or of the moment in a stretch an entry was learned at
-- (`within` its stretch's sniff). Nothing on it names a memory or an entry: what carries it is said by `smells`.
CREATE TABLE IF NOT EXISTS sniffs (
    id          INTEGER PRIMARY KEY,
    within      INTEGER REFERENCES sniffs(id),
    created_at  REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sniffs_within ON sniffs(within) WHERE within IS NOT NULL;

-- A sniff's readings: the vectors the state reader gave of it. A stretch's: each part read (`state-context`, ...), its
-- pieces a block each; and its far reading (`state-far`). A moment's: `state-narrow`, `state-wide`, `state-far`.
CREATE TABLE IF NOT EXISTS readings (
    id          INTEGER PRIMARY KEY,
    sniff_id    INTEGER NOT NULL REFERENCES sniffs(id),
    part        TEXT NOT NULL,
    piece       INTEGER NOT NULL,                     -- 0: the part's vector (whole, or its pieces' average); 1, 2, ...: a piece's
    model       TEXT NOT NULL,
    dim         INTEGER NOT NULL,
    vector      BLOB NOT NULL,
    tokens      INTEGER NOT NULL,
    pieces      INTEGER NOT NULL,
    text_hash   TEXT NOT NULL,
    made_from   TEXT NOT NULL CHECK (made_from IN ('model','record')),
    created_at  REAL NOT NULL,
    UNIQUE (sniff_id, part, piece, model)
);

-- A smell: a memory or an entry carries a sniff. `how`: what put it there. `own`: the memory of the region whose
-- stretch the sniff is of. Of a stretch's, for having mattered in it: kept, linked, learned, filed, made (one or
-- more). Of a moment's: learned (the entry learned at that moment), borrowed (an entry with no moment of its own),
-- blended (an entry the dreamer wrote from several: one sniff, its readings the middle of theirs), read (a line of a
-- source's first look, at one place the words it copied stand; one a place).
-- A merge repoints a memory's smells to the memory made; a memory or an entry deleted takes its smells with it, and a
-- sniff nothing carries any longer goes then too.
CREATE TABLE IF NOT EXISTS smells (
    id          INTEGER PRIMARY KEY,
    sniff_id    INTEGER NOT NULL REFERENCES sniffs(id),
    memory_id   TEXT REFERENCES memories(id),
    entry_id    TEXT REFERENCES entries(id),
    how         TEXT NOT NULL,
    created_at  REAL NOT NULL,
    CHECK ((memory_id IS NOT NULL) + (entry_id IS NOT NULL) = 1)
);
CREATE INDEX IF NOT EXISTS idx_smells_memory ON smells(memory_id);
CREATE INDEX IF NOT EXISTS idx_smells_entry ON smells(entry_id);
CREATE INDEX IF NOT EXISTS idx_smells_sniff ON smells(sniff_id);

-- A memory's summary's vectors.
CREATE TABLE IF NOT EXISTS embeddings (
    id          INTEGER PRIMARY KEY,
    memory_id   TEXT NOT NULL REFERENCES memories(id),
    model       TEXT NOT NULL,
    dim         INTEGER NOT NULL,
    vector      BLOB NOT NULL,
    of          TEXT NOT NULL CHECK (of IN ('holds', 'helps', 'whole'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_embeddings_memory ON embeddings(memory_id, model, of);

-- What an entry was written as being about, as written.
CREATE TABLE IF NOT EXISTS mentions (
    id          INTEGER PRIMARY KEY,
    entry_id    TEXT NOT NULL REFERENCES entries(id),
    role        TEXT NOT NULL DEFAULT 'about',
    kind        TEXT NOT NULL,
    name        TEXT NOT NULL,
    region      TEXT REFERENCES memories(id),
    at          REAL NOT NULL,
    created_by  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mentions_entry ON mentions(entry_id);

-- What a region was shown: a memory or an entry placed in view, or a source it fetched (`met_as`, as on a memory).
CREATE TABLE IF NOT EXISTS shown (
    id           INTEGER PRIMARY KEY,
    region       TEXT REFERENCES memories(id),
    block        INTEGER NOT NULL,
    memory_id    TEXT REFERENCES memories(id),
    entry_id     TEXT REFERENCES entries(id),
    met_as       TEXT,
    kind         TEXT NOT NULL DEFAULT '',
    how          TEXT NOT NULL CHECK (how IN ('memory','fetched','given')),
    content_hash TEXT NOT NULL,
    at           REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shown_block ON shown(block);
CREATE INDEX IF NOT EXISTS idx_shown_memory ON shown(memory_id);
-- Whether an entry was ever given in a view, asked for each entry of a memory. Without it each entry's ask walks the
-- whole table: slow on a large store.
CREATE INDEX IF NOT EXISTS idx_shown_entry ON shown(entry_id) WHERE entry_id IS NOT NULL;

-- THE LOG: what happened, as history. Never the only home of what is true now (that is on a row or a link).
CREATE TABLE IF NOT EXISTS events (
    id          INTEGER PRIMARY KEY,
    at          REAL NOT NULL,
    kind        TEXT NOT NULL,
    -- (no foreign keys: the log names what it was about, which may since be merged away or deleted)
    memory_id   TEXT,
    entry_id    TEXT,
    link_id     TEXT,
    region      TEXT,                                 -- the region it happened in
    weight      REAL NOT NULL DEFAULT 1.0,
    confidence  REAL,
    actor       TEXT NOT NULL,                        -- code | learner | reader | dreamer | link | reinforce | curator
    note        TEXT NOT NULL DEFAULT '{}',
    CHECK ((memory_id IS NOT NULL) + (entry_id IS NOT NULL) + (link_id IS NOT NULL) = 1)
);
CREATE INDEX IF NOT EXISTS idx_events_memory ON events(memory_id, at);
CREATE INDEX IF NOT EXISTS idx_events_entry ON events(entry_id, at);
CREATE INDEX IF NOT EXISTS idx_events_link ON events(link_id, at);
CREATE INDEX IF NOT EXISTS idx_events_sleep ON events(json_extract(note, '$.sleep')) WHERE actor = 'dreamer';

-- A memory the store no longer holds, and what stands for it now: a view drawn before a merge or a
-- deletion names ids gone by the time its region is learned, and a source met again is kept in the memory its own was
-- merged into. `now`: the memory it was merged into, through every
-- merge since (a merge repoints the rows naming what it takes, as it does every row naming a memory, so a chain is
-- folded as it is made); null: deleted, or merged into one since deleted. `met_as`: what brought the source of a memory
-- a merge took. No row: held as itself, or never held.
CREATE TABLE IF NOT EXISTS gone (
    id      TEXT PRIMARY KEY,
    now     TEXT REFERENCES memories(id),
    met_as  TEXT
);
CREATE INDEX IF NOT EXISTS idx_gone_now ON gone(now) WHERE now IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gone_met_as ON gone(met_as) WHERE met_as IS NOT NULL;

-- Something a step raised about a memory, an entry or a source met, for a person to look at.
CREATE TABLE IF NOT EXISTS flags (
    id          INTEGER PRIMARY KEY,
    memory_id   TEXT REFERENCES memories(id),
    entry_id    TEXT REFERENCES entries(id),
    met_as      TEXT,                                 -- the source it is about, kept even where that source has no memory
    kind        TEXT NOT NULL,
    text        TEXT NOT NULL,
    suggest     TEXT NOT NULL DEFAULT '',
    region      TEXT REFERENCES memories(id),
    created_at  REAL NOT NULL,
    created_by  TEXT NOT NULL,
    done_at     REAL,
    done_note   TEXT NOT NULL DEFAULT ''
);

-- THE RECORD OF CHANGES: a step is one region's learning (kind `region`) or one landing of the dreamer's (`dreamer`,
-- `who` its look); `changes` holds what each row was before an update or a delete in it, so the store can be stepped
-- back through (`steps.ts` makes the triggers).
CREATE TABLE IF NOT EXISTS steps (
    id          INTEGER PRIMARY KEY,
    kind        TEXT NOT NULL,
    who         TEXT NOT NULL DEFAULT '',
    region      TEXT,
    run_id      TEXT NOT NULL DEFAULT '',
    at          REAL NOT NULL,
    marks       TEXT NOT NULL                         -- JSON array: each table's max(rowid), in `STEP_TABLES` order
);
CREATE TABLE IF NOT EXISTS changes (
    id    INTEGER PRIMARY KEY,
    step  INTEGER,
    tbl   TEXT NOT NULL,
    rid   INTEGER NOT NULL,
    op    TEXT NOT NULL CHECK (op IN ('update','delete')),
    was   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_changes_row ON changes(tbl, rid);

-- WHAT GOES IN.
--   A learned region is one memory, attribute kind "experience": not a row of its own beside a memory.
--   A source is the memory of it. What has no memory (a folder, common knowledge, a region's own working) has no row.
--   A memory's kind is one attribute, which the dreamer may change; a file's path and a name the dreamer gave are two.
--   What is true now is on a row or a link; the log of changes is history and never the only home of it.
--   A merge repoints the links at the merged memory (the code's doing); what stands for a memory gone is `gone`.
--   A recall and a discussion each have a memory of their own, as a search has: a once-off source, given a short
--   first reading and a summary, that entries may say they came from.
--   What names a memory: code writes what it knows as the source is met, an attribute honest to its kind (a file's
--   `path`, a command's `command`, a search's `query`, a recall's `asked`, a message's id); the first reading adds
--   what it judges identifies the source, in its own names (`identified_by`). All ordinary attributes.
--   An entry's `from` is worked out as it is drawn, from its links; it is never stored.
-- The main kinds of link (all of them, and what each is, are in `links.ts`):
--   kind          ends               directed  residence  walkable  note
--   next          memory - memory    no        no         yes       one experience and the one learned after it
--   added to      memory - memory    yes       no         yes       an experience and a memory it added to
--   learned in    entry - memory     yes       no         yes       an entry and the experience it was learned in
--   cites         entry - either     yes       no         yes       straight to the entry or memory cited
--   written from  entry - entry      yes       no         yes       the dreamer's: how the store came to be
--   grouped       memory - memory    no        no         yes       a grouping (not visible) and a memory in it; an
--                                                                  entry in a grouping resides in it (`holds`)
--   helped        memory - either    yes       no         yes       an experience and what its work found helpful;
--                                                                  the reason and the rating its attributes
-- Kept apart, not links: smells (machinery for ranking); what an entry is about (`mentions`).

-- THE VIEWS. A rule for what the store's rows mean, written once here, so a query asks for
-- what it wants by name. This whole file is run each time a store is opened to write, after any step up from an older
-- version, and each view is dropped and made again: a store always holds the views as this file has them, with no new
-- version for a view changed.

-- One row for each entry in a memory: the entry, the memory it is in, and its place there. A plain join. (An entry's
-- place is a residence link, which runs from the memory to the entry.)
--   memory_id         the memory
--   id … created_by   the entry's own columns
--   forgetting        null: everyone sees it there. Above 0: the dreamer alone. 0: no one.
--   original          1: one of the entries the memory began with; 0: it came to it later
--   written, joined   the order the entry was written in, and the order it joined the memory in
DROP VIEW IF EXISTS v_entries_in_memories;
CREATE VIEW v_entries_in_memories AS
SELECT
  place.from_id AS memory_id,
  e.id,
  e.words,
  e.attributes,
  e.learned_at,
  e.created_by,
  place.forgetting,
  place.original,
  e.rowid AS written,
  place.rowid AS joined
FROM links place
JOIN entries e
  ON e.id = place.to_id
WHERE place.residence = 1;

