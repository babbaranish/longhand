import { describe, expect, it } from "vitest";
import { createPreferenceQueue } from "@/components/settings/preference-queue";

type Values = { fontSize: number; theme: string; dailyGoal: number };
const START: Values = { fontSize: 19, theme: "system", dailyGoal: 500 };

/** A server that answers each request only when the test says so. */
function manualServer() {
  const requests: Partial<Values>[] = [];
  const answers: { ok: (value?: void) => void; fail: () => void }[] = [];
  const send = (patch: Partial<Values>) =>
    new Promise<void>((ok, fail) => {
      requests.push(patch);
      answers.push({ ok, fail: () => fail(new Error("Server is busy.")) });
    });
  return { requests, answers, send };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("preference queue", () => {
  it("sends one request at a time, in order, and merges what waits into the next one", async () => {
    const server = manualServer();
    const queue = createPreferenceQueue<Values>(START, { send: server.send, onValues: () => {}, onStatus: () => {} });

    void queue.save({ fontSize: 20 });
    void queue.save({ fontSize: 21 });
    void queue.save({ theme: "dark", dailyGoal: 800 });
    await tick();
    expect(server.requests).toEqual([{ fontSize: 20 }]);

    server.answers[0]?.ok();
    await tick();
    // The two changes that waited go out together, with the newest font size.
    expect(server.requests).toEqual([{ fontSize: 20 }, { fontSize: 21, theme: "dark", dailyGoal: 800 }]);
  });

  it("resolves true when its change is saved", async () => {
    const server = manualServer();
    const queue = createPreferenceQueue<Values>(START, { send: server.send, onValues: () => {}, onStatus: () => {} });
    const saved = queue.save({ theme: "dark" });
    server.answers[0]?.ok();
    await expect(saved).resolves.toBe(true);
  });

  it("rolls back a failed key that has not changed since, and resolves false", async () => {
    const server = manualServer();
    const values: Values[] = [];
    const queue = createPreferenceQueue<Values>(START, {
      send: server.send,
      onValues: (next) => values.push(next),
      onStatus: () => {},
    });
    const saved = queue.save({ fontSize: 24 });
    server.answers[0]?.fail();
    await expect(saved).resolves.toBe(false);
    expect(values.at(-1)?.fontSize).toBe(19);
  });

  it("does not roll back a failed key that was changed again while the request was out", async () => {
    const server = manualServer();
    const values: Values[] = [];
    const queue = createPreferenceQueue<Values>(START, {
      send: server.send,
      onValues: (next) => values.push(next),
      onStatus: () => {},
    });
    void queue.save({ fontSize: 24 });
    void queue.save({ dailyGoal: 900 });
    await tick();
    queue.preview({ fontSize: 25 });
    server.answers[0]?.fail();
    await tick();
    // fontSize moved on, so it keeps the newer value. Its next save is still waiting.
    expect(values.at(-1)?.fontSize).toBe(25);
    // The change that was waiting goes out next, unaffected.
    expect(server.requests[1]).toEqual({ dailyGoal: 900 });
  });

  it("rolls back only the failed key, and keeps an unrelated change that was waiting", async () => {
    const server = manualServer();
    const values: Values[] = [];
    const queue = createPreferenceQueue<Values>(START, {
      send: server.send,
      onValues: (next) => values.push(next),
      onStatus: () => {},
    });
    void queue.save({ fontSize: 24 });
    void queue.save({ theme: "dark" });
    await tick();
    server.answers[0]?.fail();
    await tick();
    expect(values.at(-1)).toEqual({ ...START, theme: "dark" });
    expect(server.requests[1]).toEqual({ theme: "dark" });
  });

  it("previews a value without sending it", async () => {
    const server = manualServer();
    const values: Values[] = [];
    const queue = createPreferenceQueue<Values>(START, {
      send: server.send,
      onValues: (next) => values.push(next),
      onStatus: () => {},
    });
    queue.preview({ fontSize: 22 });
    await tick();
    expect(values.at(-1)?.fontSize).toBe(22);
    expect(server.requests).toHaveLength(0);
  });

  it("reports saving, then saved", async () => {
    const server = manualServer();
    const statuses: string[] = [];
    const queue = createPreferenceQueue<Values>(START, {
      send: server.send,
      onValues: () => {},
      onStatus: (kind) => statuses.push(kind),
    });
    const saved = queue.save({ theme: "dark" });
    expect(statuses.at(-1)).toBe("saving");
    server.answers[0]?.ok();
    await saved;
    expect(statuses.at(-1)).toBe("saved");
  });

  it("still says a change was undone when a later one is saved, and sends it again on retry", async () => {
    const server = manualServer();
    const statuses: string[] = [];
    let shown = START;
    const queue = createPreferenceQueue<Values>(START, {
      send: server.send,
      onValues: (next) => (shown = next),
      onStatus: (kind) => statuses.push(kind),
    });
    void queue.save({ theme: "dark" });
    void queue.save({ fontSize: 22 });
    server.answers[0]?.fail();
    await tick();
    server.answers[1]?.ok();
    await tick();
    expect(shown).toEqual({ ...START, fontSize: 22 });
    expect(statuses.at(-1)).toBe("error");

    queue.retry();
    expect(server.requests.at(-1)).toEqual({ theme: "dark" });
    server.answers[2]?.ok();
    await tick();
    expect(shown).toEqual({ ...START, fontSize: 22, theme: "dark" });
    expect(statuses.at(-1)).toBe("saved");
    // Nothing is left to send.
    queue.retry();
    expect(server.requests).toHaveLength(3);
  });
});
