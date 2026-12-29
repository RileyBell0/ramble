/**
 * The crowd as a run saves it, to carry on from: the curator's crowd with how far it has been fed, as bytes for a file
 * of its own beside the run's save (the arrays are some megabytes, too many numbers for the save's JSON), and those
 * bytes read back.
 *
 * The bytes, in order: a line naming the form; four bytes, the length of the head; the head, as JSON (the crowd's
 * numbers, and how many bytes the places' ids take); a hash of the head and of all that follows the hash; the places'
 * ids, a line each; then the crowd's arrays as the machine holds them, one after another. Bytes read back are a crowd
 * only where the form, every length and the hash agree, so a file cut short, changed or written by other code is told
 * from a whole one. A crowd saved before it kept words has none among its arrays, and is read as a crowd with no
 * words in it. The smell as its last working-out left it comes after those, with the places it is over; a crowd
 * saved before that was kept has none, and its own smell is taken for it: until then the smell was moved only where
 * it was worked out, at a cut or at a view added between cuts, so what such a crowd holds is what the last of those
 * left. Where that was an added view, the first cut after works the smell out from there and not from the cut before.
 *
 * A saved crowd is taken up only by the run it is of (`whyNotOf`): one fed further than the thinking the run saved,
 * or over the places of another store, is no crowd for this run.
 */

import type { Store } from "../store/store.ts";
import { type CrowdState, crowdLengths, crowdOf } from "./crowd.ts";
import { type CrowdKept, type SmellKept, smellOf } from "./crowd-feed.ts";
import { rows } from "./reads.ts";

/**
 * The crowd and how many blocks of the thinking, from its very beginning, it has been fed. `worked`: the smell as its
 * last working-out left it, at a cut, and how many blocks of the thinking that was up to (null: it has not been
 * worked out, and starts with nothing at the thinking's beginning). `settled`: the moment the crowd was last settled
 * at, the thinking's end then and the words it was given (null: it has not been).
 */
export type CrowdSaved = CrowdKept &
  Readonly<{
    fedTo: number;
    worked: Readonly<{ smell: SmellKept; to: number }> | null;
    settled: Readonly<{ end: number; said: string }> | null;
  }>;

const FORM = "the crowd of a run, form 1\n";

type Head = Readonly<{
  places: number;
  total: number;
  steps: number;
  fedTo: number;
  /** whether what each place was last fed is among the arrays */
  fed: boolean;
  /** whether the words at each place are among the arrays, after the rest (not said: they are not) */
  words?: boolean;
  /** how many bytes the ids take */
  ids: number;
  /** the smell as it was last worked out, after everything else: how many places it is over, its count of steps, how
   * far into the thinking it was worked out, whether what each place was last fed is among its arrays, and how many
   * bytes its ids take (not said: the file holds none; null: the crowd has none) */
  worked?: Readonly<{ places: number; steps: number; to: number; fed: boolean; ids: number }> | null;
  settled?: CrowdSaved["settled"];
}>;

/** How many bytes the hash takes, as it is written: its sixty-four letters. */
const HASH = 64;

/** The crowd's arrays in the order they are written, each with how many bytes a number of it takes. */
const arraysOf = ({
  walkers,
  tired,
  trail,
  presenceHolds,
  smellHolds,
  lately,
  fed,
  wordsLeft,
  wordsGrown,
}: CrowdState) =>
  [
    walkers,
    tired,
    trail,
    presenceHolds,
    smellHolds,
    lately,
    ...(fed === null ? [] : [fed]),
    wordsLeft,
    wordsGrown,
  ] as const;

const bytesOf = (array: Float32Array | Float64Array): Uint8Array =>
  new Uint8Array(array.buffer, array.byteOffset, array.byteLength);

const hashOf = (parts: readonly Uint8Array[]): string => {
  const hasher = new Bun.CryptoHasher("sha256");
  for (const part of parts) {
    hasher.update(part);
  }
  return hasher.digest("hex");
};

/** A saved crowd as the bytes of its file. */
export function crowdBytes({ ids, crowd, fedTo, worked, settled }: CrowdSaved): Uint8Array {
  const text = new TextEncoder();
  const namesOf = (of: readonly string[]): Uint8Array => text.encode(of.map((id) => `${id}\n`).join(""));
  const named = namesOf(ids);
  const smell = worked?.smell ?? null;
  const smellNamed = smell === null ? null : namesOf(smell.ids);
  const smellBody =
    smell === null || smellNamed === null
      ? []
      : [
          smellNamed,
          bytesOf(smell.smellHolds),
          bytesOf(smell.lately),
          ...(smell.fed === null ? [] : [bytesOf(smell.fed)]),
        ];
  const body = [named, ...arraysOf(crowd).map(bytesOf), ...smellBody];
  const head: Head = {
    places: crowd.places,
    total: crowd.total,
    steps: crowd.steps,
    fedTo,
    fed: crowd.fed !== null,
    words: true,
    ids: named.byteLength,
    worked:
      worked === null || smell === null || smellNamed === null
        ? null
        : {
            places: smell.ids.length,
            steps: smell.steps,
            to: worked.to,
            fed: smell.fed !== null,
            ids: smellNamed.byteLength,
          },
    settled,
  };
  const headed = text.encode(JSON.stringify(head));
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, headed.byteLength, true);
  return Buffer.concat([text.encode(FORM), length, headed, text.encode(hashOf([headed, ...body])), ...body]);
}

/** The saved crowd these bytes are, or why they are none (`not`). */
export function crowdFromBytes(bytes: Uint8Array): CrowdSaved | Readonly<{ not: string }> {
  const text = new TextDecoder();
  const form = new TextEncoder().encode(FORM).byteLength;
  if (bytes.byteLength < form + 4 || text.decode(bytes.subarray(0, form)) !== FORM) {
    return { not: "it is not of the form a crowd is saved in" };
  }
  const headed = new DataView(bytes.buffer, bytes.byteOffset + form, 4).getUint32(0, true);
  const hashFrom = form + 4 + headed;
  const bodyFrom = hashFrom + HASH;
  if (bytes.byteLength < bodyFrom) {
    return { not: "it is cut short" };
  }
  // (the hash first: a head that was changed is not gone by, even for the lengths it gives)
  const hash = text.decode(bytes.subarray(hashFrom, bodyFrom));
  if (hashOf([bytes.subarray(form + 4, hashFrom), bytes.subarray(bodyFrom)]) !== hash) {
    return { not: "what it holds is not what was written" };
  }
  let head: Head;
  try {
    head = JSON.parse(text.decode(bytes.subarray(form + 4, hashFrom))) as Head; // cast: as `crowdBytes` wrote it
  } catch {
    return { not: "its head cannot be read" };
  }
  const { holds, lately } = crowdLengths(head.places);
  const lengths = [head.places * 4, head.places * 4, head.places * 4, holds * 8, holds * 8, lately * 4]
    .concat(head.fed ? [head.places * 4] : [])
    .concat(head.words === true ? [head.places * 4, head.places * 4] : []);
  const was = head.worked ?? null;
  const wasLengths = crowdLengths(was?.places ?? 0);
  const smellBytes =
    was === null ? 0 : was.ids + wasLengths.holds * 8 + wasLengths.lately * 4 + (was.fed ? was.places * 4 : 0);
  const whole = bodyFrom + head.ids + lengths.reduce((sum, one) => sum + one, 0) + smellBytes;
  if (bytes.byteLength !== whole) {
    return { not: bytes.byteLength < whole ? "it is cut short" : "it is longer than the crowd it says it holds" };
  }
  const ids = text
    .decode(bytes.subarray(bodyFrom, bodyFrom + head.ids))
    .split("\n")
    .slice(0, -1);
  if (ids.length !== head.places) {
    return { not: "it does not name each of its places" };
  }
  // (each array copied out of the bytes' own buffer, so it starts where its numbers need it to and outlives the file's
  // bytes)
  let at = bytes.byteOffset + bodyFrom + head.ids;
  const next = (length: number): ArrayBuffer => {
    const copy = bytes.buffer.slice(at, at + length);
    at += length;
    return copy as ArrayBuffer; // cast: bytes read from a file are over a plain buffer, not a shared one
  };
  const state: CrowdState = {
    places: head.places,
    total: head.total,
    steps: head.steps,
    walkers: new Float32Array(next(head.places * 4)),
    tired: new Float32Array(next(head.places * 4)),
    trail: new Float32Array(next(head.places * 4)),
    presenceHolds: new Float64Array(next(holds * 8)),
    smellHolds: new Float64Array(next(holds * 8)),
    lately: new Float32Array(next(lately * 4)),
    fed: head.fed ? new Float32Array(next(head.places * 4)) : null,
    wordsLeft: head.words === true ? new Float32Array(next(head.places * 4)) : new Float32Array(head.places),
    wordsGrown: head.words === true ? new Float32Array(next(head.places * 4)) : new Float32Array(head.places),
  };
  const kept = { ids, crowd: crowdOf(state) };
  const settled = head.settled ?? null;
  if (was === null) {
    // (a file from before the smell's working-out was kept holds the smell as its last cut left it; one whose crowd
    // has not been worked out says so)
    const worked = head.worked === null ? null : { smell: smellOf(kept), to: head.fedTo };
    return { ...kept, fedTo: head.fedTo, worked, settled };
  }
  const smellIds = text
    .decode(bytes.subarray(at - bytes.byteOffset, at - bytes.byteOffset + was.ids))
    .split("\n")
    .slice(0, -1);
  at += was.ids;
  if (smellIds.length !== was.places) {
    return { not: "it does not name each place of its smell" };
  }
  const smell: SmellKept = {
    ids: smellIds,
    smellHolds: new Float64Array(next(wasLengths.holds * 8)),
    lately: new Float32Array(next(wasLengths.lately * 4)),
    fed: was.fed ? new Float32Array(next(was.places * 4)) : null,
    steps: was.steps,
  };
  return { ...kept, fedTo: head.fedTo, worked: { smell, to: was.to }, settled };
}

/**
 * Why a saved crowd is not this run's (null: it is). `thinkingEnd`: how many blocks the thinking the run saved has had,
 * from its very beginning. A crowd fed past that was fed work this run does not hold. One none of whose places the
 * store holds or ever held is over another store.
 */
export function whyNotOf(saved: CrowdSaved, db: Store, thinkingEnd: number): string | null {
  if (saved.fedTo > thinkingEnd) {
    return "it was fed further than the thinking this run saved";
  }
  if (saved.ids.length === 0) {
    return null;
  }
  const known = new Set(
    rows<{ id: string }>(
      db,
      "SELECT id FROM memories UNION ALL SELECT id FROM entries UNION ALL SELECT id FROM gone",
    ).map((row) => row.id),
  );
  return saved.ids.some((id) => known.has(id)) ? null : "none of its places is in this run's store";
}
