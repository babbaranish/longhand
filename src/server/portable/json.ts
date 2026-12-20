import { BadFile, cleanText } from "./format";

/** Brackets and commas: a little more than the largest text that text.ts allows can have. Keeps what is built small. */
const MAX_ITEMS = 2_500_000;

/** Refuses JSON that is too deep or has too many items, before anything is built from it. */
export function countItems(bytes: Uint8Array, maxDepth = Infinity): number {
  let depth = 0;
  let items = 0;
  let inText = false;
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i];
    if (inText) {
      if (c === 0x5c) i++;
      else if (c === 0x22) inText = false;
    } else if (c === 0x22) inText = true;
    else if (c === 0x7b || c === 0x5b) {
      if (++depth > maxDepth || ++items > MAX_ITEMS) throw new BadFile();
    } else if (c === 0x7d || c === 0x5d) depth--;
    else if (c === 0x2c && ++items > MAX_ITEMS) throw new BadFile();
  }
  return items;
}

/**
 * Reads JSON that may be hostile. Depth and size are counted on the bytes first, because whatever walks the result
 * afterwards does so recursively. `clean` makes every text fit for the database.
 */
export function parseJson(bytes: Uint8Array, maxDepth: number, clean = false): unknown {
  countItems(bytes, maxDepth);
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return JSON.parse(text, clean ? (_key, value) => (typeof value === "string" ? cleanText(value) : value) : undefined);
  } catch {
    throw new BadFile();
  }
}
