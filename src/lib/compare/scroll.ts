/** Where a block is, counted from the top of the text it scrolls in. */
export interface Box {
  top: number;
  bottom: number;
}
export type Measure = (pair: number) => Box | null;

/**
 * The place in one draft that belongs to a place in the other. Inside a paragraph that both have, it is as far down as
 * in the other one. Between two of those, the text that only one side has is crossed at an even pace.
 */
export function matchingPlace(y: number, pairs: number, from: Measure, to: Measure): number | null {
  // The last pair that starts at or above y.
  let low = 0;
  let high = pairs;
  while (low < high) {
    const middle = (low + high) >> 1;
    const box = from(middle);
    if (!box) return null;
    if (box.top <= y) low = middle + 1;
    else high = middle;
  }
  const start: Box = { top: 0, bottom: 0 };
  const here = low ? from(low - 1) : start;
  const there = low ? to(low - 1) : start;
  if (!here || !there) return null;
  if (y <= here.bottom) return there.top + share(y, here.top, here.bottom) * (there.bottom - there.top);
  if (low === pairs) return there.bottom + y - here.bottom;
  const nextHere = from(low);
  const nextThere = to(low);
  if (!nextHere || !nextThere) return null;
  return there.bottom + share(y, here.bottom, nextHere.top) * (nextThere.top - there.bottom);
}

const share = (y: number, top: number, bottom: number) => (bottom > top ? (y - top) / (bottom - top) : 0);

type Pane = Pick<HTMLElement, "scrollTop" | "clientHeight" | "addEventListener" | "removeEventListener">;

/** Lines two panes up by the text that is a third of the way down, where the eyes are. */
const EYES = 0.3;

/** Makes each of two panes follow the other. */
export class ScrollLink {
  on = true;
  /** Where this put each pane. A pane found there was moved from here and not by the writer, so nothing follows it. */
  private readonly put: [number, number] = [-1, -1];
  private readonly listeners = ([0, 1] as const).map((side) => () => this.scrolled(side));

  constructor(
    private readonly panes: readonly [Pane, Pane],
    private readonly match: (from: 0 | 1, y: number) => number | null,
  ) {
    panes.forEach((pane, side) => pane.addEventListener("scroll", this.listeners[side], { passive: true }));
  }

  stop() {
    this.panes.forEach((pane, side) => pane.removeEventListener("scroll", this.listeners[side]));
  }

  /** Shows a place on one side, and what belongs to it on the other. */
  show(side: 0 | 1, y: number) {
    this.move(side, y - this.panes[side].clientHeight * EYES);
    this.follow(side);
  }

  /** Brings the other side to where this one is. */
  follow(side: 0 | 1) {
    const { scrollTop, clientHeight } = this.panes[side];
    // At the very top both show their first lines, however different those are.
    const eyes = Math.min(scrollTop, clientHeight * EYES);
    const y = this.match(side, scrollTop + eyes);
    if (y !== null) this.move(side === 0 ? 1 : 0, y - eyes);
  }

  private move(side: 0 | 1, top: number) {
    this.panes[side].scrollTop = top;
    // Read back, because the browser rounds it and stops at the ends.
    this.put[side] = this.panes[side].scrollTop;
  }

  private scrolled(side: 0 | 1) {
    if (!this.on || Math.abs(this.panes[side].scrollTop - this.put[side]) < 2) return;
    this.put[side] = -1;
    this.follow(side);
  }
}
