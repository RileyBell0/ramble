/**
 * What the state reader read of a region, kept as readings (vectors a later look is matched against):
 *
 *   the stretch's       each part of its pieces, a reading a piece, with their average; and one reaching far back from
 *                       the region's middle
 *   each learning's     at the point in the region it was learned: narrow, wide and far, on a sniff of its own. One with
 *                       no point of its own borrows its neighbour's: the next one after it that has one, else the last
 *                       before it (the learnings are in the order they were learned)
 *   each first look's   line, at every place the words it copied from the source stand in the region: narrow and wide
 */

import { type Span, STATE_LAYERS, type StateRead } from "../driver/state-reader.ts";
import { averageByTokens, packVector } from "../lib/vectors.ts";
import {
  type Placed,
  placed,
  READING_PARTS,
  type ReadingKind,
  SMELLS,
  tokenAt,
  weighedAt,
} from "../shared/state-readings.ts";
import type { Store } from "../store/store.ts";
import type { Smells } from "./plan.ts";
import { addSmell, newSniff } from "./smells.ts";
import type { Spot } from "./spots.ts";

/** What the state reader gave of one piece of the thinking (`block`: where the piece ends). */
export type PieceRead = Readonly<{ block: number; model: string; parts: StateRead["parts"] }>;

/** What came of a region's readings, in numbers, for the run's log. */
export type ReadingsMade = Readonly<{
  pieces: number;
  ownReadings: number;
  borrowed: number;
  spots: number;
  unplaced: number;
}>;

/** The point in the region's own tokens each kind of reading is taken at, back into what came before it for `far`. */
const KINDS: readonly ReadingKind[] = SMELLS.storedFar.on ? ["narrow", "wide", "far"] : ["narrow", "wide"];

/** `sniff`: the region's stretch's; `learned`: its learnings, each with where in the region's text it was learned (a
 * byte of it; null: not found); `spots`: where the words its first looks copied stand (`spots.ts`). */
export function writeReadings(
  db: Store,
  sniff: number,
  reads: readonly PieceRead[],
  learned: Smells["learned"],
  spots: readonly Spot[],
  now: number,
): ReadingsMade {
  writeStretch(db, sniff, reads, now);
  const at = readingsIn(reads);

  // each learning's own
  const own = new Map<string, number>();
  for (const one of learned) {
    const readings = at === null || one.at === null ? [] : at.byte(one.at);
    if (readings.length > 0) {
      const moment = newSniff(db, sniff, now);
      for (const reading of readings) {
        addReading(db, moment, reading, now);
      }
      addSmell(db, moment, { entry: one.entry }, "learned", now);
      own.set(one.entry, moment);
    }
  }

  // a neighbour's
  let borrowed = 0;
  for (const [i, one] of learned.entries()) {
    const nearest = [...learned.slice(i), ...learned.slice(0, i).reverse()].find((other) => own.has(other.entry));
    const moment = own.get(nearest?.entry ?? "");
    if (!own.has(one.entry) && moment !== undefined) {
      addSmell(db, moment, { entry: one.entry }, "borrowed", now);
      borrowed += 1;
    }
  }

  // a first look's lines, at each place the words it copied stand (nearly always deep in the source, so what is read
  // there is what the thinker was reading; no far one)
  let ofSpots = 0;
  for (const one of spots) {
    const readings = at?.byte(one.at, ["narrow", "wide"]) ?? [];
    if (readings.length > 0) {
      const moment = newSniff(db, sniff, now);
      for (const reading of readings) {
        addReading(db, moment, reading, now);
      }
      addSmell(db, moment, { entry: one.entry }, "read", now);
      ofSpots += 1;
    }
  }

  for (const reading of at?.middle() ?? []) {
    addReading(db, sniff, reading, now);
  }
  return {
    pieces: reads.length,
    ownReadings: own.size,
    borrowed,
    spots: ofSpots,
    unplaced: learned.length - own.size - borrowed,
  };
}

/** Pieces' own texts as one text: a blank line between, an empty one adding nothing. A learning's point is a byte of
 * this. */
export function joined(texts: readonly string[]): string {
  return texts.reduce((text, own) => (text === "" ? own : `${text}\n\n${own}`), "");
}

type Reading = Readonly<{
  part: string;
  piece: number;
  model: string;
  vector: readonly number[];
  tokens: number;
  pieces: number;
  textHash: string;
}>;

/** Each part the reader read (but what came before a piece, which is only for the far readings), at each layer: a
 * reading a piece, numbered from 1, and their average, number 0. */
function writeStretch(db: Store, sniff: number, reads: readonly PieceRead[], now: number): void {
  const parts = new Map<string, Reading[]>();
  for (const read of reads) {
    for (const part of read.parts.filter((one) => one.name !== "lead")) {
      for (const { block: layer, vector } of part.blocks) {
        if (vector !== null) {
          const model = `${read.model}@${layer}`;
          const key = `${model} ${part.name}`;
          const had = parts.get(key) ?? [];
          const { tokens, textHash } = part;
          const piece = had.length + 1;
          // (`state-`: the name the curator looks a part's readings up by)
          had.push({ part: `state-${part.name}`, piece, model, vector: [...vector], tokens, pieces: 1, textHash });
          parts.set(key, had);
        }
      }
    }
  }
  for (const pieces of parts.values()) {
    const [first] = pieces;
    if (first !== undefined) {
      const average = {
        ...first,
        piece: 0,
        vector: averageByTokens(pieces),
        tokens: pieces.reduce((sum, one) => sum + one.tokens, 0),
        textHash: sha256(pieces.map((one) => one.textHash).join("\n")),
      };
      for (const one of [average, ...pieces]) {
        addReading(db, sniff, { ...one, pieces: pieces.length }, now);
      }
    }
  }
}

/** The region's pieces laid end to end, to take readings at a place in them; null: nothing of them was read span by
 * span. */
function readingsIn(reads: readonly PieceRead[]) {
  const partOf = (read: PieceRead, name: string) => read.parts.find((part) => part.name === name)?.own;
  const own = reads.flatMap((read) => {
    const part = partOf(read, SMELLS.asking);
    return part === undefined ? [] : [{ ...part, model: read.model, lead: partOf(read, "lead")?.spans ?? [] }];
  });
  const [first] = own;
  const spans = own.flatMap((one, i): Span[] => {
    const before = joined(own.slice(0, i).map((earlier) => earlier.text));
    const start = before === "" ? 0 : Buffer.byteLength(`${before}\n\n`, "utf8");
    return one.spans.map((span) => ({ ...span, start: span.start + start, end: span.end + start }));
  });
  if (first === undefined || spans.length === 0) {
    return null;
  }
  const line = placed(spans);
  const leadTokens = first.lead.reduce((sum, span) => sum + span.tokens, 0);
  const withLead: readonly Placed[] = [...placed(first.lead, -leadTokens), ...line];
  const textHash = sha256(joined(own.map((one) => one.text)));

  const take = (kind: ReadingKind, at: number): Reading[] => {
    const shape = kind === "far" ? SMELLS.storedFar.shape : SMELLS[kind];
    const reading = weighedAt(kind === "far" ? withLead : line, at, shape);
    return reading === null
      ? []
      : [
          {
            part: READING_PARTS[kind],
            piece: 0,
            model: `${first.model}@${STATE_LAYERS}`,
            vector: [...reading.vector],
            tokens: reading.tokens,
            pieces: 1,
            textHash: sha256(JSON.stringify([textHash, at, shape])),
          },
        ];
  };
  const last = line.at(-1);
  const length = last === undefined ? 0 : last.from + last.tokens;
  return {
    /** every kind, at a byte of the region's text */
    byte: (byte: number, kinds = KINDS): Reading[] => kinds.flatMap((kind) => take(kind, tokenAt(spans, line, byte))),
    /** the far one, at the region's middle */
    middle: (): Reading[] => (SMELLS.storedFar.on ? take("far", length / 2) : []),
  };
}

function addReading(db: Store, sniff: number, one: Reading, now: number): void {
  db.query(
    `INSERT INTO readings (
       sniff_id, part, piece, model, dim, vector, tokens, pieces, text_hash, made_from, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'model', ?)`,
  ).run(
    sniff,
    one.part,
    one.piece,
    one.model,
    one.vector.length,
    packVector(one.vector),
    one.tokens,
    one.pieces,
    one.textHash,
    now,
  );
}

const sha256 = (data: string): string => new Bun.CryptoHasher("sha256").update(data).digest("hex");
