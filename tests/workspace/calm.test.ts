import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createCalm } from "@/components/workspace/calm";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function watch() {
  const states: boolean[] = [];
  return { states, calm: createCalm((on) => states.push(on), 3_000) };
}

it("fades once while the writer types and returns after a pause", () => {
  const { states, calm } = watch();
  calm.typed();
  vi.advanceTimersByTime(2_000);
  calm.typed();
  vi.advanceTimersByTime(2_000);
  expect(states).toEqual([true]);
  vi.advanceTimersByTime(1_000);
  expect(states).toEqual([true, false]);
});

it("returns when the pointer really moves, not when text scrolls under it or the table shakes", () => {
  const { states, calm } = watch();
  calm.moved(100, 100);
  calm.typed();
  calm.moved(100, 100);
  calm.moved(102, 101);
  expect(states).toEqual([true]);
  calm.moved(105, 101);
  expect(states).toEqual([true, false]);
});

it("returns on focus and stays quiet after it is stopped", () => {
  const { states, calm } = watch();
  calm.typed();
  calm.wake();
  expect(states).toEqual([true, false]);
  calm.typed();
  calm.stop();
  vi.advanceTimersByTime(10_000);
  expect(states).toEqual([true, false, true]);
});
