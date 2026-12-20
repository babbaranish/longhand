import { describe, expect, it } from "vitest";
import { type Box, matchingPlace, ScrollLink } from "@/lib/compare/scroll";

// The right draft has a long new passage between the first two paragraphs they share.
const LEFT: Box[] = [{ top: 20, bottom: 120 }, { top: 140, bottom: 240 }, { top: 240, bottom: 1240 }];
const RIGHT: Box[] = [{ top: 20, bottom: 220 }, { top: 820, bottom: 920 }, { top: 920, bottom: 1920 }];
const at = (boxes: Box[]) => (pair: number) => boxes[pair] ?? null;
const toRight = (y: number) => matchingPlace(y, 3, at(LEFT), at(RIGHT));
const toLeft = (y: number) => matchingPlace(y, 3, at(RIGHT), at(LEFT));

describe("matching places", () => {
  it("keeps a place inside a paragraph at the same part of it", () => {
    expect(toRight(20)).toBe(20);
    expect(toRight(70)).toBe(120);
    expect(toRight(190)).toBe(870);
    expect(toRight(740)).toBe(1420);
  });
  it("crosses what only one side has at an even pace", () => {
    expect(toRight(130)).toBe(520);
    expect(toLeft(520)).toBe(130);
  });
  it("keeps the distance after the last paragraph, and starts at the top", () => {
    expect(toRight(1300)).toBe(1980);
    expect(toRight(0)).toBe(0);
  });
  it("goes there and back to the same place, and never backwards", () => {
    let before = -1;
    for (let y = 0; y < 1400; y += 7) {
      const there = toRight(y)!;
      expect(there).toBeGreaterThanOrEqual(before);
      expect(toLeft(there)).toBeCloseTo(y, 6);
      before = there;
    }
  });
  it("works without any paragraph in common, and gives up when one can't be measured", () => {
    expect(matchingPlace(300, 0, at([]), at([]))).toBe(300);
    expect(matchingPlace(300, 3, () => null, at(RIGHT))).toBeNull();
  });
});

/** A box that scrolls like a browser's: whole pixels, limits, and the event a moment later, only when it moved. */
class FakePane extends EventTarget {
  clientHeight = 600;
  pending = false;
  moves = 0;
  private top = 0;
  constructor(private height: number) {
    super();
  }
  get scrollTop() {
    return this.top;
  }
  set scrollTop(value: number) {
    const next = Math.round(Math.max(0, Math.min(value, this.height - this.clientHeight)));
    if (next === this.top) return;
    this.top = next;
    this.pending = true;
    this.moves++;
  }
  frame() {
    if (!this.pending) return;
    this.pending = false;
    this.dispatchEvent(new Event("scroll"));
  }
}

describe("scrolling together", () => {
  const start = () => {
    const panes = [new FakePane(2000), new FakePane(3000)] as const;
    const link = new ScrollLink(panes as never, (from, y) => (from === 0 ? toRight(y) : toLeft(y)));
    const frames = (count = 10) => {
      for (let i = 0; i < count; i++) panes.forEach((pane) => pane.frame());
    };
    return { panes, link, frames };
  };

  it("follows either side without ever moving the one that leads", () => {
    const { panes: [left, right], frames } = start();
    left.scrollTop = 500;
    frames();
    expect(left.scrollTop).toBe(500);
    expect(right.scrollTop).toBe(1180);
    expect([left.moves, right.moves]).toEqual([1, 1]);
    right.scrollTop = 100;
    frames();
    expect(right.scrollTop).toBe(100);
    expect([left.moves, right.moves]).toEqual([2, 2]);
  });

  it("does not answer its own echo during one long fast scroll", () => {
    const { panes: [left, right], frames } = start();
    for (let y = 10; y <= 900; y += 10) {
      left.scrollTop = y;
      frames(1);
      expect(left.scrollTop).toBe(y);
    }
    frames();
    expect(left.moves).toBe(90);
    expect(right.scrollTop).toBe(1580);
  });

  it("can be switched off, shows a place on both sides, and lets go when stopped", () => {
    const { panes: [left, right], link, frames } = start();
    link.on = false;
    left.scrollTop = 500;
    frames();
    expect(right.scrollTop).toBe(0);
    link.follow(0);
    expect(right.scrollTop).toBe(1180);
    link.show(1, 920);
    expect(right.scrollTop).toBe(740);
    expect(left.scrollTop).toBe(60);
    link.on = true;
    link.stop();
    left.scrollTop = 900;
    frames();
    expect(right.scrollTop).toBe(740);
  });
});
