import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isDue, nextBackup } from "@/server/drive/due";

const startDueBackups = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/server/services/drive", () => ({ startDueBackups }));

describe("when an automatic backup is due", () => {
  const at = (time: string) => new Date(`2026-12-${time}:00.000Z`);
  const times = { autoHours: 24, connectedAt: at("01T08:00"), lastBackupAt: at("20T08:00"), failedAt: null };

  it("is due the chosen number of hours after the last one started", () => {
    expect(isDue(times, at("21T07:59"))).toBe(false);
    expect(isDue(times, at("21T08:00"))).toBe(true);
    expect(isDue({ ...times, autoHours: 6 }, at("20T14:00"))).toBe(true);
    expect(isDue({ ...times, autoHours: 168 }, at("26T08:00"))).toBe(false);
  });

  it("is due at once without an earlier one, and after a long sleep", () => {
    expect(isDue({ ...times, lastBackupAt: null }, at("01T08:00"))).toBe(true);
    expect(isDue(times, at("30T00:00"))).toBe(true);
  });

  it("waits an hour after a failure", () => {
    const failed = { ...times, failedAt: at("21T08:10") };
    expect(isDue(failed, at("21T09:09"))).toBe(false);
    expect(nextBackup(failed)).toEqual(at("21T09:10"));
    expect(isDue({ ...failed, lastBackupAt: null }, at("21T09:09"))).toBe(false);
    // An old failure does not bring the next one forward.
    expect(nextBackup({ ...times, failedAt: at("20T07:00") })).toEqual(at("21T08:00"));
  });
});

describe("the timer", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("looks once in a while, on one timer, and survives a failure", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    startDueBackups.mockRejectedValueOnce(Object.assign(new Error("The Salt Road"), { code: "57P01" }));
    for (let loaded = 0; loaded < 2; loaded++) {
      vi.resetModules();
      (await import("@/server/drive/schedule")).startSchedule();
    }
    await vi.advanceTimersByTimeAsync(29_000);
    expect(startDueBackups).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith("automatic backup", "Error", "57P01"));
    expect(startDueBackups).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await vi.waitFor(() => expect(startDueBackups).toHaveBeenCalledTimes(3));
  });
});
