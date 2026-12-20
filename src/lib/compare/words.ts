/** A stretch of a paragraph's text, counted from its start. */
export interface Range {
  from: number;
  to: number;
}

/** A word or a sign. `is` is what it is compared by, which includes its formatting and any unusual space before it. */
export interface Token extends Range {
  is: string;
}

/** More differences than this in one paragraph and it was rewritten: single words would no longer say anything. */
const MAX_EDITS = 800;

type Edit = [fromA: number, toA: number, fromB: number, toB: number];

/** The shortest way from one list to the other, after Myers (1986). Null when it takes more than `limit` steps. */
export function edits(a: string[], b: string[], limit = MAX_EDITS): Edit[] | null {
  let start = 0;
  let endA = a.length;
  let endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const lengthA = endA - start;
  const lengthB = endB - start;
  if (!lengthA && !lengthB) return [];
  if (!lengthA || !lengthB) return [[start, endA, start, endB]];

  const max = Math.min(limit, lengthA + lengthB);
  const middle = max + 1;
  const reach = new Int32Array(2 * max + 3);
  // What was reached before each round, only as wide as that round reads it.
  const rounds: Int32Array[] = [];
  const goesDown = (at: Int32Array, offset: number, k: number, d: number) =>
    k === -d || (k !== d && at[offset + k - 1] < at[offset + k + 1]);

  for (let d = 0; d <= max; d++) {
    rounds.push(reach.slice(middle - d - 1, middle + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = goesDown(reach, middle, k, d) ? reach[middle + k + 1] : reach[middle + k - 1] + 1;
      while (x < lengthA && x - k < lengthB && a[start + x] === b[start + x - k]) x++;
      reach[middle + k] = x;
      if (x >= lengthA && x - k >= lengthB) return walkBack(d, k);
    }
  }
  return null;

  function walkBack(last: number, diagonal: number): Edit[] {
    const found: Edit[] = [];
    for (let d = last, k = diagonal; d > 0; d--) {
      const before = rounds[d];
      const down = goesDown(before, d + 1, k, d);
      k = down ? k + 1 : k - 1;
      const x = start + before[d + 1 + k];
      const y = x - k;
      const next = found.at(-1);
      const toA = down ? x : x + 1;
      const toB = down ? y + 1 : y;
      if (next && next[0] === toA && next[2] === toB) {
        next[0] = x;
        next[2] = y;
      } else found.push([x, toA, y, toB]);
    }
    return found.reverse();
  }
}

/** "a", "of" or a comma between two changed stretches did not stay, it only happens to be in both. */
const isSlight = (is: string) => is.length <= 2 || !/[\p{L}\p{N}]/u.test(is);

export interface WordChanges {
  left: Range[];
  right: Range[];
}

/** What differs between two versions of a paragraph, in whole words. The whole of both where that can't be said. */
export function compareWords(left: { text: string; tokens: Token[] }, right: { text: string; tokens: Token[] }): WordChanges {
  const found = edits(left.tokens.map(({ is }) => is), right.tokens.map(({ is }) => is));
  if (!found) return { left: whole(left.text), right: whole(right.text) };

  const merged: Edit[] = [];
  for (const edit of found) {
    const last = merged.at(-1);
    if (last && edit[0] - last[1] === 1 && isSlight(left.tokens[last[1]].is)) {
      last[1] = edit[1];
      last[3] = edit[3];
    } else merged.push(edit);
  }
  const ranges = (tokens: Token[], from: 0 | 2) =>
    merged.flatMap((edit) => (edit[from] < edit[from + 1] ? [{ from: tokens[edit[from]].from, to: tokens[edit[from + 1] - 1].to }] : []));
  return { left: ranges(left.tokens, 0), right: ranges(right.tokens, 2) };
}

const whole = (text: string): Range[] => (text ? [{ from: 0, to: text.length }] : []);
