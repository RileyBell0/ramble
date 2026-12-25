/**
 * The rows `read-memory.ts` asks the store for, each read by a schema: its shape checked, and the row turned into the
 * thing the reader wants of it.
 */

import { z } from "zod";
import { InstantSchema } from "../lib/dates.ts";
import type { TieEnd, TieName } from "../shared/context/types.ts";
import { GENERAL } from "./rules.ts";

// the ties a thing says of another, each stored on a link from it under the name it is said by
export const SAID: readonly TieName[] = [
  "changed_by",
  "corrected_by",
  "settled_by",
  "linked_from",
  "exception_to",
  "continues",
  "differs",
  "adds_to",
  "linked_to",
];

// the few that the thing at the other end says too, and what it calls them
export const SAID_BACK: Readonly<Record<string, TieName>> = {
  exception_to: "exception_in",
  continues: "continued_by",
  differs: "differs",
  adds_to: "added_to_by",
  linked_to: "linked_from",
};

// a row's attributes: its JSON read, and of them the ones that are drawn, which are those whose value is a word
const AttributesSchema = z.string().transform((json) => z.record(z.string(), z.unknown()).parse(JSON.parse(json)));
const drawn = (attributes: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(attributes).flatMap(([name, value]) => (typeof value === "string" ? [[name, value]] : [])),
  );

// a memory's own row, read as the memory short of its entries and ties, with whether it is an experience's and, if
// so, when the region it is the memory of began and ended
export const MemorySchema = z
  .object({
    id: z.string(),
    experience: z.number(),
    attributes: AttributesSchema,
    summary_holds: z.string(),
    summary_gist: z.string(),
    summary_line: z.string(),
    started_at: InstantSchema.nullable(),
    finished_at: InstantSchema.nullable(),
  })
  .transform((row) => ({
    experience: row.experience === 1,
    region: row.started_at === null ? null : { started: row.started_at, ended: row.finished_at ?? row.started_at },
    memory: {
      databaseId: row.id,
      attrs: drawn(row.attributes),
      summaries: { summary: row.summary_holds, gist: row.summary_gist, line: row.summary_line },
    },
  }));

// a row of `v_entries_in_memories`, read as the entry it is, short of its ties and what it cites (`linksOf`), with the
// three things only a drawing wants to know: whether it is one the memory began with, whether it is forgotten there,
// and how often it was met again
export const ResidingSchema = z
  .object({
    id: z.string(),
    words: z.string(),
    attributes: AttributesSchema,
    learned_at: InstantSchema,
    original: z.number(),
    forgetting: z.number().nullable(),
  })
  .transform(({ id, words, attributes, learned_at, original, forgetting }) => ({
    original: original === 1,
    forgotten: forgetting !== null,
    repeated: typeof attributes["repeated"] === "number" ? attributes["repeated"] : 0,
    entry: {
      databaseId: id,
      learnedAt: learned_at,
      attrs: drawn(attributes),
      fromGeneralKnowledge: (attributes[GENERAL] ?? null) !== null,
      text: words,
    },
  }));

// a row of a thing's links (`linksOf`), read as the name the tie is said by at this end and what is at the other: a
// link to the thing (`back`) is said by its other name. `how`: the dreamer's own words for it, where it gave any
export const TiedSchema = z
  .object({
    kind: z.string(),
    back: z.number(),
    is: z.enum(["entry", "memory"]),
    id: z.string(),
    how: z.string().nullable(),
  })
  .transform(({ kind, back, is, id, how }) => ({
    how,
    name: back === 1 ? (SAID_BACK[kind] ?? kind) : kind,
    end: (is === "entry" ? { entry: id } : { memory: id }) satisfies TieEnd,
  }));
