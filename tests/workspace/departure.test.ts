import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDeparture, type Wait } from "@/components/workspace/departure";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setUp() {
  const waits: Wait[] = [];
  let arrive!: () => void;
  let fail!: (error: Error) => void;
  const send = vi.fn(() => new Promise<void>((resolve, reject) => { arrive = resolve; fail = reject; }));
  const go = vi.fn();
  const refused = vi.fn();
  const departure = createDeparture({ send, go, refused, show: (wait) => waits.push(wait) });
  return { waits, send, go, refused, departure, arrive: () => arrive(), fail: (error: Error) => fail(error) };
}
const settled = () => vi.advanceTimersByTimeAsync(0);

it("shows at once that it waits, and goes when the text has arrived", async () => {
  const { waits, go, departure, arrive } = setUp();
  departure.ask();
  expect([waits, go.mock.calls.length]).toEqual([["short"], 0]);
  arrive();
  await settled();
  expect(go).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(waits).toEqual(["short"]);
});

it("offers a way on after five seconds, and then goes only once", async () => {
  const { waits, go, departure, arrive } = setUp();
  departure.ask();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(waits).toEqual(["short", "long"]);
  departure.goAnyway();
  arrive();
  await settled();
  expect(go).toHaveBeenCalledOnce();
});

it("stays and gives the reason when the text can't be sent", async () => {
  const { waits, go, refused, departure, fail } = setUp();
  departure.ask();
  fail(new Error("no"));
  await settled();
  expect([waits, go.mock.calls.length]).toEqual([["short", "none"], 0]);
  expect(refused).toHaveBeenCalledWith(new Error("no"));
});

it("does not go or complain after the writer chose to stay or left for another page", async () => {
  for (const ending of ["arrive", "fail"] as const) {
    const { waits, go, refused, departure, arrive, fail } = setUp();
    departure.ask();
    departure.cancel();
    if (ending === "arrive") arrive();
    else fail(new Error("no"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect([waits.at(-1), go.mock.calls.length, refused.mock.calls.length]).toEqual(["none", 0, 0]);
  }
});

it("asks only once while it waits", () => {
  const { send, departure } = setUp();
  departure.ask();
  departure.ask();
  expect(send).toHaveBeenCalledOnce();
});
