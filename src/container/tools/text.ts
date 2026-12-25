/** A file's first bytes, and a text cut to a length without half a character. */

import { closeSync, openSync, readSync } from "node:fs";

/** A file's first `most` bytes at most, read a piece at a time, whatever size the disk claims. */
export function readUpTo(path: string, most: number): Buffer {
  const pieces: Buffer[] = [];
  let total = 0;
  const fd = openSync(path, "r");
  try {
    const chunk = Buffer.alloc(1 << 16);
    for (let n = readSync(fd, chunk, 0, Math.min(chunk.length, most), null); n > 0; ) {
      pieces.push(Buffer.from(chunk.subarray(0, n)));
      total += n;
      n = total >= most ? 0 : readSync(fd, chunk, 0, Math.min(chunk.length, most - total), null);
    }
  } finally {
    closeSync(fd);
  }
  return Buffer.concat(pieces);
}

/** The first `limit` UTF-16 units of `text`, without half a character (opencode's `TextBoundary.head`). */
export function head(text: string, limit: number): string {
  if (text.length <= limit) {
    return text;
  }
  const code = text.charCodeAt(limit - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? limit - 1 : limit);
}

/** The last `limit` UTF-16 units of `text`, without half a character (opencode's `TextBoundary.tail`). */
export function tail(text: string, limit: number): string {
  if (text.length <= limit) {
    return text;
  }
  const start = text.length - limit;
  const code = text.charCodeAt(start);
  return text.slice(code >= 0xdc00 && code <= 0xdfff ? start + 1 : start);
}

/** The last `limit` bytes decoded, a cut character's leading part skipped (opencode's `TextBoundary.utf8Tail`). */
export function utf8Tail(bytes: Buffer, limit: number): string {
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  if (bytes.length <= limit) {
    return decoder.decode(bytes);
  }
  let index = bytes.length - limit;
  const end = Math.min(bytes.length, index + 3);
  while (index < end && ((bytes[index] ?? 0) & 0xc0) === 0x80) {
    index++;
  }
  return decoder.decode(bytes.subarray(index));
}
