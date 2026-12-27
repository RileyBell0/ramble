/**
 * What an entry the dreamer writes smells of. The regions the entries it is written from mattered in are carried over as
 * they are. Of the moments those were learned at it is given one, their blend, so that an entry written from many has no
 * more chances of being near than any other, however often it is written over.
 */

import { averageByTokens, packVector } from "../../lib/vectors.ts";
import type { Store } from "../../store/store.ts";
import { type LookWriter, listed, rows } from "../writer.ts";

export function giveSmells(w: LookWriter, entry: string, from: readonly string[]): void {
  w.db
    .query(
      `INSERT INTO smells (sniff_id, memory_id, entry_id, how, created_at)
        SELECT s.sniff_id, NULL, ?, min(s.how), min(s.created_at) FROM smells s JOIN sniffs ON sniffs.id = s.sniff_id
        WHERE s.entry_id IN ${listed(from)} AND sniffs.within IS NULL GROUP BY s.sniff_id ORDER BY min(s.id)`,
    )
    .run(entry, ...from);

  const carried = momentsOf(w.db, from);
  const newest = carried.at(-1);
  if (newest === undefined) {
    return;
  }
  const one = carried.every(({ sniff }) => sniff === newest.sniff);
  w.db
    .query("INSERT INTO smells (sniff_id, memory_id, entry_id, how, created_at) VALUES (?, NULL, ?, ?, ?)")
    .run(one ? newest.sniff : blendOf(w, carried, newest.within), entry, one ? "learned" : "blended", w.clock());
}

type Moment = Readonly<{ entry: string; sniff: number; within: number }>;

/** The moments these entries carry, the newest last. */
const momentsOf = (db: Store, entries: readonly string[]): Moment[] =>
  rows<Moment>(
    db,
    `SELECT DISTINCT s.entry_id AS entry, s.sniff_id AS sniff, sniffs.within FROM smells s
      JOIN sniffs ON sniffs.id = s.sniff_id
      WHERE s.entry_id IN ${listed(entries)} AND sniffs.within IS NOT NULL ORDER BY sniffs.within, s.sniff_id`,
    ...entries,
  );

type Vector = Readonly<{ sniff: number; part: string; model: string; dim: number; vector: Uint8Array; hash: string }>;

/** A new sniff whose readings are the middle of these moments', each entry counting once whatever it carries. */
function blendOf(w: LookWriter, moments: readonly Moment[], within: number): number {
  const now = w.clock();
  const sniff = Number(
    w.db.query("INSERT INTO sniffs (within, created_at) VALUES (?, ?)").run(within, now).lastInsertRowid,
  );
  const readings = rows<Vector>(
    w.db,
    `SELECT sniff_id AS sniff, part, model, dim, vector, text_hash AS hash FROM readings
      WHERE piece = 0 AND sniff_id IN (SELECT value FROM json_each(?)) ORDER BY sniff_id`,
    JSON.stringify(moments.map((one) => one.sniff)),
  );
  const like = Map.groupBy(readings, ({ part, model, dim }) => JSON.stringify([part, model, dim]));
  for (const same of like.values()) {
    const [{ part, model, dim }] = same as [Vector]; // cast: a group holds one or more
    const bySniff = new Map(same.map((one) => [one.sniff, new Float32Array(one.vector.slice().buffer)]));
    const entries = [...Map.groupBy(moments, (one) => one.entry).values()].flatMap((its) => {
      const vectors = its.flatMap((one) => bySniff.get(one.sniff) ?? []);
      return vectors.length === 0 ? [] : [middleOf(vectors)];
    });
    w.db
      .query(
        `INSERT INTO readings (
           sniff_id, part, piece, model, dim, vector, tokens, pieces, text_hash, made_from, created_at
         ) VALUES (?, ?, 0, ?, ?, ?, 0, ?, ?, 'record', ?)`,
      )
      .run(sniff, part, model, dim, packVector(middleOf(entries)), same.length, hashOf(same), now);
  }
  return sniff;
}

const middleOf = (vectors: readonly ArrayLike<number>[]): number[] =>
  averageByTokens(vectors.map((vector) => ({ vector, tokens: 0 })));

const hashOf = (readings: readonly Vector[]): string =>
  new Bun.CryptoHasher("sha256").update(readings.map((one) => one.hash).join("\n")).digest("hex");
