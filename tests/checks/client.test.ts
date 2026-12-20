import { afterEach, beforeEach, expect, it, vi } from "vitest";

class FakeWorker {
  static made: FakeWorker[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  sent: { id: number; text: string }[] = [];
  ended = false;
  constructor() {
    FakeWorker.made.push(this);
  }
  postMessage(message: { id: number; text: string }) {
    this.sent.push(message);
  }
  terminate() {
    this.ended = true;
  }
}

let harperCheck: typeof import("@/lib/checks/client").harperCheck;
beforeEach(async () => {
  FakeWorker.made = [];
  vi.stubGlobal("Worker", FakeWorker);
  vi.resetModules();
  ({ harperCheck } = await import("@/lib/checks/client"));
});
afterEach(() => void vi.unstubAllGlobals());

it("starts no worker until the first check, then keeps one", () => {
  expect(FakeWorker.made).toHaveLength(0);
  void harperCheck("One.");
  void harperCheck("Two.");
  expect(FakeWorker.made).toHaveLength(1);
});

it("matches answers to questions in any order", async () => {
  const one = harperCheck("One.");
  const two = harperCheck("Two.");
  const [worker] = FakeWorker.made;
  const finding = { excerpt: "Two" };
  worker.onmessage!({ data: { id: worker.sent[1].id, findings: [finding] } });
  worker.onmessage!({ data: { id: worker.sent[0].id, findings: [] } });
  expect(await two).toEqual([finding]);
  expect(await one).toEqual([]);
});

it.each([
  ["the engine does not load", (worker: FakeWorker) => worker.onmessage!({ data: { failed: true } })],
  ["the worker does not start", (worker: FakeWorker) => worker.onerror!({})],
])("fails every waiting check when %s, and starts again when asked", async (_, fail) => {
  const waiting = Promise.allSettled([harperCheck("One."), harperCheck("Two.")]);
  fail(FakeWorker.made[0]);
  expect((await waiting).map(({ status }) => status)).toEqual(["rejected", "rejected"]);
  expect(FakeWorker.made[0].ended).toBe(true);
  void harperCheck("One.");
  expect(FakeWorker.made).toHaveLength(2);
});

it("lets the engine go after a minute without questions, and starts it again when asked", async () => {
  vi.useFakeTimers();
  try {
    const answer = (worker: FakeWorker, at: number) => worker.onmessage!({ data: { id: worker.sent[at].id, findings: [] } });
    void harperCheck("One.");
    const [worker] = FakeWorker.made;
    answer(worker, 0);
    vi.advanceTimersByTime(50_000);
    void harperCheck("Two.");
    vi.advanceTimersByTime(70_000);
    expect(worker.ended).toBe(false);
    answer(worker, 1);
    vi.advanceTimersByTime(60_000);
    expect(worker.ended).toBe(true);
    void harperCheck("Three.");
    expect(FakeWorker.made).toHaveLength(2);
  } finally {
    vi.useRealTimers();
  }
});
