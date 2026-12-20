import { describe, expect, it } from "vitest";
import { daysBetween, lastDays, monthStart, streak, totalsBy, weekStart } from "@/lib/streak";

const days = (entries: Record<string, number>) => new Map(Object.entries(entries));

describe("streak", () => {
  it("is 0 when nothing was written", () => {
    expect(streak(new Map(), "2026-03-10")).toBe(0);
  });

  it("counts consecutive days ending today", () => {
    expect(streak(days({ "2026-03-08": 5, "2026-03-09": 1, "2026-03-10": 300 }), "2026-03-10")).toBe(3);
  });

  it("counts from yesterday while today is still empty", () => {
    expect(streak(days({ "2026-03-08": 5, "2026-03-09": 1 }), "2026-03-10")).toBe(2);
  });

  it("is 0 when today and yesterday are both empty", () => {
    expect(streak(days({ "2026-03-07": 900 }), "2026-03-10")).toBe(0);
  });

  it("stops at a gap", () => {
    expect(streak(days({ "2026-03-07": 1, "2026-03-09": 1, "2026-03-10": 1 }), "2026-03-10")).toBe(2);
  });

  it("does not count days with 0 words", () => {
    expect(streak(days({ "2026-03-09": 0, "2026-03-10": 4 }), "2026-03-10")).toBe(1);
  });

  it("crosses the month boundary (2026 is not a leap year)", () => {
    expect(streak(days({ "2026-02-27": 1, "2026-02-28": 1, "2026-03-01": 1 }), "2026-03-01")).toBe(3);
  });

  it("crosses the year boundary", () => {
    expect(streak(days({ "2026-12-30": 1, "2026-12-31": 1, "2027-01-01": 1 }), "2027-01-01")).toBe(3);
  });

  it("counts 29 February in a leap year", () => {
    expect(streak(days({ "2028-02-28": 1, "2028-02-29": 1, "2028-03-01": 1 }), "2028-03-01")).toBe(3);
  });

  it("does not break across daylight saving changes", () => {
    // US clocks change on 2026-03-08 and 2026-11-01, Europe on 2026-03-29 and 2026-10-25.
    const around = ["2026-03-07", "2026-03-08", "2026-03-09", "2026-03-29", "2026-03-30"];
    expect(streak(days(Object.fromEntries(around.map((d) => [d, 1]))), "2026-03-30")).toBe(2);
    const run = ["2026-10-24", "2026-10-25", "2026-10-26"];
    expect(streak(days(Object.fromEntries(run.map((d) => [d, 1]))), "2026-10-26")).toBe(3);
  });
});

describe("lastDays", () => {
  it("returns n days ending today, oldest first", () => {
    expect(lastDays("2026-03-10", 3)).toEqual(["2026-03-08", "2026-03-09", "2026-03-10"]);
  });

  it("crosses the month boundary", () => {
    expect(lastDays("2026-03-02", 3)).toEqual(["2026-02-28", "2026-03-01", "2026-03-02"]);
  });

  it("crosses the year boundary", () => {
    expect(lastDays("2027-01-01", 2)).toEqual(["2026-12-31", "2027-01-01"]);
  });

  it("returns 14 days for the stats window", () => {
    const window = lastDays("2026-12-20", 14);
    expect(window).toHaveLength(14);
    expect(window[0]).toBe("2026-12-07");
    expect(window[13]).toBe("2026-12-20");
  });
});

describe("weekStart", () => {
  it("starts weeks on Monday", () => {
    // 2026-12-20 is a Sunday, so its week began on Monday 2026-12-14.
    expect(weekStart("2026-12-20")).toBe("2026-12-14");
    expect(weekStart("2026-12-14")).toBe("2026-12-14");
    expect(weekStart("2026-12-21")).toBe("2026-12-21");
  });

  it("goes back across the month and year boundaries", () => {
    // 2027-01-01 is a Friday.
    expect(weekStart("2027-01-01")).toBe("2026-12-28");
    // 2026-03-01 is a Sunday.
    expect(weekStart("2026-03-01")).toBe("2026-02-23");
  });
});

describe("monthStart", () => {
  it("is the first of the same month", () => {
    expect(monthStart("2026-12-20")).toBe("2026-12-01");
    expect(monthStart("2028-02-29")).toBe("2028-02-01");
  });
});

describe("daysBetween", () => {
  it("counts whole days, across clock changes and leap days", () => {
    expect(daysBetween("2026-03-07", "2026-03-30")).toBe(23);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
    expect(daysBetween("2026-12-20", "2026-12-19")).toBe(-1);
  });
});

describe("totalsBy", () => {
  it("adds days up into weeks and months, oldest first", () => {
    const list = lastDays("2026-12-20", 22).map((day) => ({ day, words: 1 }));
    expect(totalsBy(list, weekStart)).toEqual([
      { day: "2026-11-23", words: 1 },
      { day: "2026-11-30", words: 7 },
      { day: "2026-12-07", words: 7 },
      { day: "2026-12-14", words: 7 },
    ]);
    expect(totalsBy(list, monthStart)).toEqual([
      { day: "2026-11-01", words: 2 },
      { day: "2026-12-01", words: 20 },
    ]);
  });

  it("finds twelve whole months in 366 days, also in a leap year", () => {
    for (const today of ["2026-12-31", "2028-12-31", "2027-01-01"]) {
      const months = totalsBy(lastDays(today, 366).map((day) => ({ day, words: 1 })), monthStart).slice(-12);
      expect(months).toHaveLength(12);
      expect(months[0].words).toBeGreaterThanOrEqual(28);
      expect(monthStart(months[0].day)).toBe(months[0].day);
    }
  });
});
