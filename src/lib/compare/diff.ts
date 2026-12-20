import type { Node } from "@tiptap/pm/model";
import { compareWords, type Token, type WordChanges } from "./words";

/** A paragraph, heading, image or scene break, wherever it stands in lists and quotes. */
export interface Block {
  node: Node;
  /** where it starts in the document it was read from */
  pos: number;
}

/** One line of the comparison: a block on both sides, or on one. The numbers count the blocks of each side. */
export interface Row {
  left: number | null;
  right: number | null;
  /** null when both are the same */
  words: WordChanges | null;
}

/** What the next and previous buttons step through: a changed paragraph, or neighbours that found no other version. */
export interface Change {
  kind: "added" | "removed" | "replaced" | "changed";
  /** the first block on each side, null on the side that has none */
  left: number | null;
  right: number | null;
}

export interface Comparison {
  docs: [Node, Node];
  left: Block[];
  right: Block[];
  rows: Row[];
  changes: Change[];
}

interface Reading {
  text: string;
  tokens: Token[];
  /** Equal for blocks that look the same: the same words, formatting and style. */
  key: string;
  /** Letters in each word, all its uses together. Long words say more about a paragraph than "the" and "and". */
  bag: Map<string, number>;
  letters: number;
}

/** Less in common than this, and two paragraphs are two different ones. */
const ALIKE = 0.45;
/** Shorter ones, such as "Yes.", come up anywhere, so they don't hold their neighbours in place. */
const ANCHOR_LETTERS = 20;
/** Pairs of paragraphs to weigh in one stretch: 3,000 on each side. Beyond that the stretch is shown as replaced. */
const MAX_PAIRS = 9_000_000;

// shortcut: Chinese and Japanese have no spaces between words, so a changed sentence there is marked whole. Needs
// Intl.Segmenter if books in those languages come up.
const TOKEN = /(\s*)([\p{L}\p{N}\p{M}]+(?:['’][\p{L}\p{N}\p{M}]+)*|[^\s])|\s+$/gu;
const WORD = /[\p{L}\p{N}\p{M}]+/gu;

// An edit leaves every other paragraph the same object, so typing reads and compares again only what it touched.
const readings = new WeakMap<Node, Reading>();
const compared = new WeakMap<Node, WeakMap<Node, WordChanges>>();

function formatting(node: Node): string {
  return node.marks
    .filter((mark) => mark.type.name !== "comment")
    .map((mark) => mark.type.name + (mark.type.name === "link" ? String(mark.attrs.href) : ""))
    .sort()
    .join();
}

function read(node: Node): Reading {
  const known = readings.get(node);
  if (known) return known;

  const text = node.textBetween(0, node.content.size, undefined, "\n");
  const runs: { from: number; to: number; style: string }[] = [];
  node.forEach((child, from) => {
    const style = formatting(child);
    const last = runs.at(-1);
    if (last?.style === style) last.to = from + child.nodeSize;
    else runs.push({ from, to: from + child.nodeSize, style });
  });

  let run = 0;
  const tokens = Array.from(text.matchAll(TOKEN), ({ 0: match, 1: space = match, 2: sign = "", index }): Token => {
    const from = index + (sign ? space.length : 0);
    const to = index + match.length;
    while (runs[run] && runs[run].to <= from) run++;
    let style = "";
    for (let i = run; runs[i] && runs[i].from < to; i++) {
      if (style || runs[i].style) style += `|${Math.max(0, runs[i].from - from)}${runs[i].style}`;
    }
    return { from, to, is: (space === " " ? "" : space) + sign + style };
  });

  const bag = new Map<string, number>();
  let letters = 0;
  for (const [word] of text.toLowerCase().matchAll(WORD)) {
    bag.set(word, (bag.get(word) ?? 0) + word.length);
    letters += word.length;
  }
  const attrs = Object.entries(node.attrs).filter(([, value]) => value !== null && value !== "");
  const styles = runs.some((one) => one.style) ? JSON.stringify(runs) : "";
  const reading = { text, tokens, key: [node.type.name, JSON.stringify(attrs), styles, text].join("\n"), bag, letters };
  readings.set(node, reading);
  return reading;
}

interface Side {
  blocks: Block[];
  readings: Reading[];
  keys: string[];
}

function* readBlocks(doc: Node): Generator<void, Side> {
  const side: Side = { blocks: [], readings: [], keys: [] };
  const found: [Block, string][] = [];
  const collect = (parent: Node, start: number, path: string) =>
    parent.forEach((node, offset) => {
      const pos = start + offset;
      if (node.isTextblock || node.isAtom) found.push([{ node, pos }, path]);
      else collect(node, pos + 1, `${path}${node.type.name}>`);
    });
  collect(doc, 0, "");
  for (const [block, path] of found) {
    const reading = read(block.node);
    side.blocks.push(block);
    side.readings.push(reading);
    side.keys.push(path + reading.key);
    yield;
  }
  return side;
}

type Pair = [left: number, right: number];
interface Stretch {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
}

/** Long paragraphs that are in both drafts once, word for word, and in the same order. They cut the rest into short stretches. */
function anchors(a: Side, b: Side, { fromA, toA, fromB, toB }: Stretch): Pair[] {
  const places = new Map<string, { left: number; right: number }>();
  const note = (side: Side, name: "left" | "right", from: number, to: number) => {
    for (let i = from; i < to; i++) {
      if (side.readings[i].letters < ANCHOR_LETTERS) continue;
      const place = places.get(side.keys[i]) ?? { left: -1, right: -1 };
      // -2 is more than once
      place[name] = place[name] === -1 ? i : -2;
      places.set(side.keys[i], place);
    }
  };
  note(a, "left", fromA, toA);
  note(b, "right", fromB, toB);

  // The longest run of them that is in the same order on both sides. What was moved drops out.
  const ends: { pair: Pair; before: number }[] = [];
  const tails: number[] = [];
  for (const { left, right } of places.values()) {
    if (left < 0 || right < 0) continue;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (ends[tails[middle]].pair[1] < right) low = middle + 1;
      else high = middle;
    }
    ends.push({ pair: [left, right], before: low ? tails[low - 1] : -1 });
    tails[low] = ends.length - 1;
  }
  const pairs: Pair[] = [];
  for (let i = tails.at(-1) ?? -1; i >= 0; i = ends[i].before) pairs.push(ends[i].pair);
  return pairs.reverse();
}

/** Pairs up the paragraphs of a stretch so that the most text finds its other version, without crossing over. */
function* pairAlike(a: Side, b: Side, { fromA, toA, fromB, toB }: Stretch, late: () => boolean): Generator<void, Pair[]> {
  const rows = toA - fromA;
  const columns = toB - fromB;
  if (!rows || !columns || rows * columns > MAX_PAIRS) return [];

  const uses = new Map<string, { column: number; letters: number }[]>();
  for (let j = 0; j < columns; j++) {
    for (const [word, letters] of b.readings[fromB + j].bag) {
      const list = uses.get(word);
      if (list) list.push({ column: j, letters });
      else uses.set(word, [{ column: j, letters }]);
    }
  }
  yield;

  const UP = 1;
  const LEFT = 2;
  const PAIR = 3;
  const steps = new Uint8Array(rows * columns);
  const shared = new Float64Array(columns);
  let above = new Float64Array(columns + 1);
  let best = new Float64Array(columns + 1);
  for (let i = 0; i < rows; i++) {
    const reading = a.readings[fromA + i];
    shared.fill(0);
    for (const [word, letters] of reading.bag) {
      for (const use of uses.get(word) ?? []) shared[use.column] += Math.min(letters, use.letters);
    }
    for (let j = 0; j < columns; j++) {
      const other = b.readings[fromB + j];
      const letters = reading.letters + other.letters;
      const alike = a.keys[fromA + i] === b.keys[fromB + j] ? 1 : letters ? (0.99 * 2 * shared[j]) / letters : 0;
      // A long paragraph outweighs a few short ones that it would otherwise lose its place to.
      const paired = alike >= ALIKE ? above[j] + alike * (1 + Math.min(letters, 400) / 100) : -1;
      const up = above[j + 1];
      const left = best[j];
      const most = Math.max(paired, up, left);
      best[j + 1] = most;
      steps[i * columns + j] = most === paired ? PAIR : most === up ? UP : LEFT;
    }
    [above, best] = [best, above];
    if (late()) return [];
    yield;
  }

  const pairs: Pair[] = [];
  for (let i = rows - 1, j = columns - 1; i >= 0 && j >= 0; ) {
    const step = steps[i * columns + j];
    if (step === PAIR) pairs.push([fromA + i--, fromB + j--]);
    else if (step === UP) i--;
    else j--;
  }
  return pairs.reverse();
}

function* align(a: Side, b: Side, late: () => boolean): Generator<void, Pair[]> {
  const pairs: Pair[] = [];
  let start = 0;
  let endA = a.keys.length;
  let endB = b.keys.length;
  while (start < endA && start < endB && a.keys[start] === b.keys[start]) pairs.push([start, start++]);
  while (endA > start && endB > start && a.keys[endA - 1] === b.keys[endB - 1]) {
    endA--;
    endB--;
  }

  const ends: Pair = [endA, endB];
  let fromA = start;
  let fromB = start;
  for (const anchor of [...anchors(a, b, { fromA, toA: endA, fromB, toB: endB }), ends]) {
    pairs.push(...(yield* pairAlike(a, b, { fromA, toA: anchor[0], fromB, toB: anchor[1] }, late)));
    if (anchor === ends) break;
    pairs.push(anchor);
    fromA = anchor[0] + 1;
    fromB = anchor[1] + 1;
  }
  for (; endA < a.keys.length; endA++, endB++) pairs.push([endA, endB]);
  return pairs;
}

/**
 * Finds what differs between two drafts. It pauses after every small step, so that whoever runs it can let the writer
 * type in between. Once `late` says so, paragraphs that have not found their other version yet are shown as replaced.
 */
export function* compareDocs(left: Node, right: Node, late: () => boolean = () => false): Generator<void, Comparison> {
  const a = yield* readBlocks(left);
  const b = yield* readBlocks(right);
  const rows: Row[] = [];
  const changes: Change[] = [];

  let nextA = 0;
  let nextB = 0;
  for (const [i, j] of [...(yield* align(a, b, late)), [a.keys.length, b.keys.length]]) {
    const removed = nextA < i;
    const added = nextB < j;
    if (removed || added) {
      const kind = removed && added ? "replaced" : removed ? "removed" : "added";
      changes.push({ kind, left: removed ? nextA : null, right: added ? nextB : null });
    }
    for (; nextA < i; nextA++) rows.push({ left: nextA, right: null, words: null });
    for (; nextB < j; nextB++) rows.push({ left: null, right: nextB, words: null });
    nextA = i + 1;
    nextB = j + 1;
    if (i === a.keys.length) break;
    const same = a.keys[i] === b.keys[j];
    rows.push({ left: i, right: j, words: same ? null : between(a, b, i, j) });
    if (same) continue;
    changes.push({ kind: "changed", left: i, right: j });
    yield;
  }
  return { docs: [left, right], left: a.blocks, right: b.blocks, rows, changes };
}

function between(a: Side, b: Side, i: number, j: number): WordChanges {
  const { node } = a.blocks[i];
  const other = b.blocks[j].node;
  const known = compared.get(node) ?? new WeakMap<Node, WordChanges>();
  compared.set(node, known);
  const words = known.get(other) ?? compareWords(a.readings[i], b.readings[j]);
  known.set(other, words);
  return words;
}

/** Runs a job a few milliseconds at a time. Returns what stops it. */
export function inSlices<T>(job: Generator<void, T>, done: (result: T) => void, slice = 8): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const work = () => {
    const until = performance.now() + slice;
    do {
      const step = job.next();
      if (step.done) return done(step.value);
    } while (performance.now() < until);
    timer = setTimeout(work);
  };
  timer = setTimeout(work);
  return () => clearTimeout(timer);
}
