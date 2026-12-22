import type { ProjectType } from "./types";

const EMPTY = 34;
const THICKEST = 200;

/**
 * Words to thickness, in pixels for a novel 304 high; the stylesheet scales all of it to the window. Real paper is linear, but then a first chapter would be invisible or an epic absurd,
 * so early words count for more: 34px empty, 64 at 20,000 words, 103 at 80,000, 134 at 150,000.
 */
export function spineThickness(words: number): number {
  return Math.min(THICKEST, Math.round(EMPTY + 0.0788 * Math.max(0, words) ** 0.6));
}

/** The thickness still to be written before the book reaches its target. */
export function targetGap(words: number, target: number | null): number {
  return target === null ? 0 : Math.max(0, spineThickness(target) - spineThickness(words));
}

const HEIGHTS: Record<ProjectType, number> = {
  novel: 304, screenplay: 296, novella: 284, poetry: 272, short_story: 264, essay: 256,
};

export function spineHeight(type: ProjectType): number {
  return HEIGHTS[type];
}

const TYPE_SIZES = [26, 22, 19, 16, 14];
const LINE_HEIGHT = 1.2;
const MOST_LINES = 3;
/** Height the stamped bands take from the title. Matches the padding of .spine in shelf.module.css. */
const BANDS = 62;
/** Wrapped lines rarely fill up, so count on this share of each. */
const FILL = 0.88;

/** Chinese, Japanese and Korean characters. */
const WIDE = /[\u1100-\u11ff\u2e80-\uffdc]/g;

/** Literata titles come to about 0.56 em per letter, capitals and spaces included. Wide characters are a full em. */
const emsOf = (text: string) => {
  const wide = text.match(WIDE)?.length ?? 0;
  return wide + (text.length - wide) * 0.56;
};

/** Wide characters stay upright on a spine. Any other title turns as a whole, or its curly quotes would stand apart. */
export const standsUpright = (title: string) => title.search(WIDE) >= 0;

/**
 * The largest title that fits the spine, on as many lines as its thickness allows.
 * `text` is cut short only when the title does not fit at the smallest size.
 */
export function lettering(
  title: string,
  thickness: number,
  height: number,
): { size: number; lines: number; text: string } {
  const ems = emsOf(title);
  const room = height - BANDS;
  const linesAt = (size: number) =>
    Math.min(MOST_LINES, Math.max(1, Math.floor((thickness - 12) / (size * LINE_HEIGHT))));

  for (const size of TYPE_SIZES) {
    if (size > thickness * 0.48) continue;
    const lines = ems * size <= room ? 1 : Math.ceil((ems * size) / (room * FILL));
    // A single line has no wrapping loss, and CSS adds the ellipsis if the estimate was short.
    if (lines <= linesAt(size)) return { size, lines, text: title };
  }

  const size = TYPE_SIZES[TYPE_SIZES.length - 1];
  const lines = linesAt(size);
  if (lines === 1) return { size, lines, text: title };
  const letters = Array.from(title);
  while (emsOf(letters.join("")) * size > lines * room * FILL) letters.pop();
  return { size, lines, text: `${letters.slice(0, -1).join("").trimEnd()}…` };
}

export interface Box {
  left: number;
  top: number;
  width: number;
}

/** The book an arrow key leads to, or null when the key means nothing here. */
export function stepBook(boxes: Box[], from: number, key: string): number | null {
  const last = boxes.length - 1;
  if (key === "ArrowRight") return Math.min(last, from + 1);
  if (key === "ArrowLeft") return Math.max(0, from - 1);
  if (key === "Home") return 0;
  if (key === "End") return last;
  if (key !== "ArrowDown" && key !== "ArrowUp") return null;

  const { left, top, width } = boxes[from];
  const rows = boxes.map((box) => box.top).filter((y) => (key === "ArrowDown" ? y > top : y < top));
  if (rows.length === 0) return from;
  const row = key === "ArrowDown" ? Math.min(...rows) : Math.max(...rows);
  const distance = (box: Box) => Math.abs(box.left + box.width / 2 - (left + width / 2));
  return boxes.reduce(
    (best, box, i) => (box.top === row && (best < 0 || distance(box) < distance(boxes[best])) ? i : best),
    -1,
  );
}

/** A second press at the same spot soon after the first, whatever has moved under the pointer since. */
export interface Press {
  x: number;
  y: number;
  at: number;
}
export function isDoublePress(first: Press, second: Press): boolean {
  return second.at - first.at < 500 && Math.hypot(second.x - first.x, second.y - first.y) <= 8;
}
