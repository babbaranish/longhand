import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadWhenIdle } from "@/components/workspace/idle";

let quiet: (() => void)[] = [];
const settle = () => new Promise((done) => setImmediate(done));
async function idle() {
  quiet.shift()?.();
  await settle();
}

beforeEach(() => {
  quiet = [];
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("requestIdleCallback", (run: () => void) => quiet.push(run));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("loads nothing before the page is idle, then one piece each time it is", async () => {
  const pieces = [vi.fn(async () => {}), vi.fn(async () => {})];
  loadWhenIdle(pieces);
  await settle();
  expect(pieces[0]).not.toHaveBeenCalled();
  await idle();
  expect(pieces.map((piece) => piece.mock.calls.length)).toEqual([1, 0]);
  await idle();
  expect(pieces.map((piece) => piece.mock.calls.length)).toEqual([1, 1]);
});

it("goes on after a piece that does not load", async () => {
  const next = vi.fn(async () => {});
  loadWhenIdle([() => Promise.reject(new Error("offline")), next]);
  await idle();
  await idle();
  expect(next).toHaveBeenCalledOnce();
});

it("loads nothing more once stopped", async () => {
  const piece = vi.fn(async () => {});
  loadWhenIdle([piece])();
  await idle();
  expect(piece).not.toHaveBeenCalled();
});

it("loads nothing on a connection that saves data", async () => {
  vi.stubGlobal("navigator", { connection: { saveData: true } });
  const piece = vi.fn(async () => {});
  loadWhenIdle([piece]);
  await settle();
  expect(quiet).toHaveLength(0);
  expect(piece).not.toHaveBeenCalled();
});

it("works without idle callbacks, as in Safari", async () => {
  vi.stubGlobal("requestIdleCallback", undefined);
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const pieces = [vi.fn(async () => {}), vi.fn(async () => {})];
  loadWhenIdle(pieces);
  await vi.advanceTimersByTimeAsync(1000);
  expect(pieces.map((piece) => piece.mock.calls.length)).toEqual([1, 0]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(pieces[1]).toHaveBeenCalledOnce();
});
