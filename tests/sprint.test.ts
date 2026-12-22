import { describe, expect, it } from "vitest";
import { clampMinutes, countSprint, endSprint, parseSprint, settle, startSprint, type Sprint } from "@/lib/sprint";

const MIN = 60_000;
const T0 = 1_800_000_000_000;

/** A 15 minute sprint on a book of 800 words. */
const fresh = (): Sprint => startSprint("book-1", 15, 800, T0);

describe("clampMinutes", () => {
  it("keeps minutes between 1 and 180", () => {
    expect(clampMinutes(0)).toBe(1);
    expect(clampMinutes(-5)).toBe(1);
    expect(clampMinutes(500)).toBe(180);
    expect(clampMinutes(25)).toBe(25);
    expect(clampMinutes(45.6)).toBe(46);
    expect(clampMinutes(Number.NaN)).toBe(1);
  });
});

describe("start", () => {
  it("starts at now and ends after the chosen minutes", () => {
    const s = startSprint("book-1", 25, 800, T0);
    expect(s).toEqual({ projectId: "book-1", startedAt: T0, endsAt: T0 + 25 * MIN, startWords: 800, words: 0, done: false });
  });

  it("clamps the length", () => {
    expect(startSprint("book-1", 999, 0, T0).endsAt).toBe(T0 + 180 * MIN);
  });
});

describe("count", () => {
  it("counts the words written since the start", () => {
    const s = countSprint(fresh(), 850, T0 + MIN, 800);
    expect(s.words).toBe(50);
  });

  it("returns the same object when the number did not change", () => {
    const s = fresh();
    expect(countSprint(s, 800, T0 + MIN, 800)).toBe(s);
  });

  it("does nothing on a tab's first reading, which only sets its baseline", () => {
    const s = fresh();
    expect(countSprint(s, 900, T0 + MIN, undefined)).toBe(s);
  });
});

describe("freeze at the end", () => {
  it("ignores words typed after endsAt and keeps the last count", () => {
    const running = countSprint(fresh(), 900, T0 + MIN, 800);
    const late = countSprint(running, 1_200, T0 + 15 * MIN + 5_000, 900);
    expect(late.done).toBe(true);
    expect(late.words).toBe(100);
  });

  it("does not count when the word count changes exactly at endsAt", () => {
    const s = countSprint(fresh(), 1_000, T0 + 15 * MIN, 800);
    expect(s.done).toBe(true);
    expect(s.words).toBe(0);
  });
});

describe("end early", () => {
  it("marks the sprint done and keeps the words", () => {
    const s = endSprint(countSprint(fresh(), 830, T0 + MIN, 800), T0 + 6 * MIN);
    expect(s.done).toBe(true);
    expect(s.words).toBe(30);
    expect(s.endsAt).toBe(T0 + 6 * MIN);
  });

  it("reads back one that lasted seconds", () => {
    const s = endSprint(fresh(), T0 + 5_000);
    expect(parseSprint(JSON.stringify(s))).toEqual(s);
  });

  it("leaves a finished sprint as it is", () => {
    const done = settle(fresh(), T0 + 16 * MIN);
    expect(endSprint(done, T0)).toBe(done);
  });
});

describe("reload", () => {
  it("reads back what was saved, unchanged", () => {
    const s = countSprint(fresh(), 880, T0 + MIN, 800);
    expect(parseSprint(JSON.stringify(s))).toEqual(s);
  });
});

describe("ended while away", () => {
  it("shows as done with the last counted words", () => {
    const saved = countSprint(fresh(), 870, T0 + MIN, 800);
    const back = settle(saved, T0 + 40 * MIN);
    expect(back.done).toBe(true);
    expect(back.words).toBe(70);
  });

  it("stays running before the end", () => {
    const s = fresh();
    expect(settle(s, T0 + 14 * MIN)).toBe(s);
  });
});

describe("broken storage", () => {
  const valid = JSON.stringify(fresh());

  it("reads nothing from empty, broken or wrong values", () => {
    expect(parseSprint(null)).toBeNull();
    expect(parseSprint("")).toBeNull();
    expect(parseSprint("{not json")).toBeNull();
    expect(parseSprint("null")).toBeNull();
    expect(parseSprint("[]")).toBeNull();
    expect(parseSprint(JSON.stringify({ ...fresh(), projectId: 7 }))).toBeNull();
    expect(parseSprint(JSON.stringify({ ...fresh(), projectId: "" }))).toBeNull();
    expect(parseSprint(JSON.stringify({ ...fresh(), done: "yes" }))).toBeNull();
    expect(parseSprint(JSON.stringify({ ...fresh(), startedAt: "now" }))).toBeNull();
    expect(parseSprint(JSON.stringify({ ...fresh(), words: -3 }))).toBeNull();
    expect(parseSprint(JSON.stringify({ ...fresh(), words: 1.5 }))).toBeNull();
  });

  it("rejects a length outside 1 to 180 minutes", () => {
    expect(parseSprint(JSON.stringify({ ...fresh(), endsAt: T0 + 180 * MIN + 1 }))).toBeNull();
    expect(parseSprint(JSON.stringify({ ...fresh(), endsAt: T0 }))).toBeNull();
  });

  it("accepts a valid saved sprint", () => {
    expect(parseSprint(valid)).toEqual(fresh());
  });
});

describe("two tabs", () => {
  it("a tab with older words does not pull the count down", () => {
    // Another tab counted 100 words. This tab still shows 800 and must stay quiet.
    const shared = countSprint(fresh(), 900, T0 + MIN, 800);
    expect(countSprint(shared, 800, T0 + 2 * MIN, 800)).toBe(shared);
  });

  it("a tab that has just loaded older words does not write them", () => {
    const shared = countSprint(fresh(), 900, T0 + MIN, 800);
    expect(countSprint(shared, 800, T0 + 2 * MIN, undefined)).toBe(shared);
  });

  it("a tab that catches up writes the true number", () => {
    const shared = countSprint(fresh(), 900, T0 + MIN, 800);
    expect(countSprint(shared, 950, T0 + 2 * MIN, 800).words).toBe(150);
  });
});

describe("words deleted", () => {
  it("never goes below 0", () => {
    const s = countSprint(fresh(), 600, T0 + MIN, 800);
    expect(s.words).toBe(0);
  });

  it("follows the net count once the text is back above the start", () => {
    const low = countSprint(fresh(), 600, T0 + MIN, 800);
    expect(countSprint(low, 820, T0 + 2 * MIN, 600).words).toBe(20);
  });
});
