import { describe, expect, it } from "vitest";
import { localDay } from "@/lib/words";
import { acceptDay, autoVersionsToPrune, needsAutoVersion, writerDay } from "@/server/manuscript/policy";
import { utcOffset } from "@/server/http";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const now = new Date("2026-06-15T12:30:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const words = (n: number, word = "word") => Array.from({ length: n }, (_, i) => word + i).join(" ");

describe("acceptDay", () => {
  it("accepts the writer's date within two days of the server's and otherwise uses the server's", () => {
    const at = new Date(2026, 5, 15, 9);
    expect(acceptDay("2026-06-15", at)).toBe("2026-06-15");
    expect(acceptDay("2026-06-13", at)).toBe("2026-06-13");
    expect(acceptDay("2026-06-17", at)).toBe("2026-06-17");
    expect(acceptDay("2026-06-12", at)).toBe("2026-06-15");
    expect(acceptDay("2027-06-15", at)).toBe("2026-06-15");
    expect(acceptDay("nonsense", at)).toBe("2026-06-15");
  });
});

describe("writerDay", () => {
  const sent = (value?: string) => utcOffset(new Request("http://x.invalid", { headers: value === undefined ? {} : { "X-Utc-Offset": value } }));

  it("is the day in the writer's time zone, or the server's own when the browser did not say", () => {
    const late = new Date("2026-06-15T20:00:00Z");
    expect([sent("-330"), sent("0"), sent("480")].map((offset) => writerDay(late, offset))).toEqual(["2026-06-16", "2026-06-15", "2026-06-15"]);
    for (const nonsense of [undefined, "", "soon", "1e9", "99999"]) expect(writerDay(late, sent(nonsense))).toBe(localDay(late));
  });
});

describe("needsAutoVersion", () => {
  const check = (previous: string, next: string, kept: string, age = MINUTE) =>
    needsAutoVersion({ previous, next, newest: { createdAt: ago(age), text: () => kept }, now });

  it("never keeps an empty chapter", () => {
    expect(needsAutoVersion({ previous: "", next: "Hi", newest: null, now })).toBe(false);
  });
  it("keeps one when there is none yet, or the newest is more than 10 minutes old", () => {
    expect(needsAutoVersion({ previous: "Hi", next: "Hi you", newest: null, now })).toBe(true);
    expect(check("Hi", "Hi you", "Hi", 11 * MINUTE)).toBe(true);
    expect(check("Hi", "Hi you", "Hi", 9 * MINUTE)).toBe(false);
  });
  it("is not held up by a version dated in the future, after a clock change", () => {
    expect(check("Hi", "Hi you", "Hi", -DAY)).toBe(true);
  });
  it("keeps recent words that no version holds before they are removed", () => {
    expect(check(words(180), "", "")).toBe(true);
    const pasted = `${words(3600)} ${words(1400, "pasted")}`;
    expect(check(pasted, words(3600), words(3600))).toBe(true);
    expect(check(words(500), words(500, "other"), "")).toBe(true); // pasted over, just as long
    expect(check(words(20), "", "")).toBe(false);
  });
  it("keeps nothing more when the newest version already holds the words", () => {
    expect(check(words(5000), "", words(5000))).toBe(false);
    expect(check(words(500), "", words(500).split(" ").reverse().join(" "))).toBe(false);
  });
  it("does not read the version when nothing was removed", () => {
    const text = () => {
      throw new Error("should not be read");
    };
    expect(needsAutoVersion({ previous: words(50), next: words(60), newest: { createdAt: ago(MINUTE), text }, now })).toBe(false);
  });

  /** Runs saves one after another, a second apart, keeping versions as the server would. */
  function run(saves: string[]) {
    const kept = [""];
    for (let i = 1; i < saves.length; i++) {
      if (check(saves[i - 1], saves[i], kept[kept.length - 1])) kept.push(saves[i - 1]);
    }
    return kept.slice(1);
  }
  it("keeps the text once when it is deleted bit by bit", () => {
    const saves = Array.from({ length: 301 }, (_, i) => words(300 - i));
    expect(run(saves)).toEqual([words(300)]);
  });
  it("keeps nothing extra while the writer is only typing, saves in the middle of words included", () => {
    const text = words(300);
    expect(run(Array.from({ length: Math.ceil(text.length / 3) }, (_, i) => text.slice(0, i * 3)))).toEqual([]);
  });
});

describe("autoVersionsToPrune", () => {
  const every = (step: number, from: number, to: number) => {
    const out: { id: string; createdAt: Date }[] = [];
    for (let age = from; age < to; age += step) out.push({ id: String(age), createdAt: ago(age) });
    return out;
  };
  const kept = (versions: { id: string; createdAt: Date }[], at = now) => {
    const pruned = new Set(autoVersionsToPrune(versions, at));
    return versions.filter((v) => !pruned.has(v.id));
  };

  it("keeps everything from the last 24 hours", () => {
    expect(autoVersionsToPrune(every(10 * MINUTE, 0, DAY), now)).toEqual([]);
  });
  it("keeps the newest of each hour for 14 days", () => {
    const versions = every(10 * MINUTE, 2 * DAY, 3 * DAY);
    const left = kept(versions);
    expect(left).toHaveLength(25); // 24 hours that start at half past touch 25 clock hours
    expect(left[1].createdAt.getUTCMinutes()).toBe(50);
  });
  it("keeps one a day for a year, then one a week", () => {
    expect(kept(every(HOUR, 20 * DAY, 30 * DAY)).length).toBeLessThanOrEqual(11);
    expect(kept(every(HOUR, 20 * DAY, 30 * DAY)).length).toBeGreaterThanOrEqual(10);
    const weekly = kept(every(DAY, 400 * DAY, 470 * DAY)).length;
    expect(weekly).toBeGreaterThanOrEqual(10);
    expect(weekly).toBeLessThanOrEqual(11);
  });
  it("keeps versions dated in the future, after a clock change", () => {
    expect(autoVersionsToPrune([{ id: "a", createdAt: ago(-DAY) }, { id: "b", createdAt: ago(-DAY) }], now)).toEqual([]);
  });
  it("does not depend on the order it is given, and settles", () => {
    const versions = every(7 * HOUR, 0, 500 * DAY);
    const left = kept(versions);
    expect(kept([...versions].reverse()).map((v) => v.id).sort()).toEqual(left.map((v) => v.id).sort());
    expect(kept(left)).toEqual(left);
  });
  it("still has at least one version for every week after a year of daily pruning", () => {
    let versions: { id: string; createdAt: Date }[] = [];
    for (let day = 0; day < 500; day++) {
      const at = new Date(now.getTime() + day * DAY);
      versions.push({ id: String(day), createdAt: at });
      versions = kept(versions, at);
    }
    const times = versions.map((v) => v.createdAt.getTime());
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(14 * DAY);
  });
});
