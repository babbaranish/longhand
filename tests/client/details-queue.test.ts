import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDraftQueue,
  fieldPatch,
  KEEPALIVE_LIMIT,
  NOT_SAVED,
  type Patch,
  type QueueStatus,
} from "@/components/details/draft-queue";

/** The server merges frontMatter key by key and other fields by replacing them. */
function mergeInto(server: Record<string, unknown>, patch: Patch) {
  for (const [key, value] of Object.entries(patch)) {
    if (key === "frontMatter") Object.assign(server.frontMatter as Record<string, unknown>, value);
    else server[key] = value;
  }
}

type Sent = { patch: Record<string, unknown>; keepalive: boolean };

function setup(overrides: { failTimes?: number } = {}) {
  const sent: Sent[] = [];
  const statuses: QueueStatus[] = [];
  let failTimes = overrides.failTimes ?? 0;
  const queue = createDraftQueue({
    debounceMs: 800,
    retryMs: 2000,
    send: async (patch, options) => {
      if (failTimes > 0) {
        failTimes -= 1;
        throw new Error("Server is busy. Try again.");
      }
      sent.push({ patch, keepalive: options.keepalive });
    },
    onStatus: (status) => statuses.push(status),
  });
  return { sent, statuses, queue };
}

describe("draft queue", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits 800 ms after typing, then sends the newest value once", async () => {
    const { sent, queue } = setup();
    queue.change("title", { title: "A" });
    queue.change("title", { title: "Ab" });
    await vi.advanceTimersByTimeAsync(799);
    expect(sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual([{ patch: { title: "Ab" }, keepalive: false }]);
  });

  it("sends at once for a choice that is not text", async () => {
    const { sent, queue } = setup();
    queue.change("status", { status: "editing" }, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([{ patch: { status: "editing" }, keepalive: false }]);
  });

  it("sends a waiting field on commit, and nothing when nothing waits", async () => {
    const { sent, queue } = setup();
    queue.change("subtitle", { subtitle: "Long" });
    queue.commit("subtitle");
    await vi.advanceTimersByTimeAsync(0);
    queue.commit("subtitle");
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toHaveLength(1);
  });

  it("flushes waiting fields with keepalive when the body is small", async () => {
    const { sent, queue } = setup();
    queue.change("synopsis", { synopsis: "Short" });
    queue.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([{ patch: { synopsis: "Short" }, keepalive: true }]);
  });

  it("drops keepalive when the body is over the limit", async () => {
    const { sent, queue } = setup();
    queue.change("synopsis", { synopsis: "x".repeat(KEEPALIVE_LIMIT + 1) });
    queue.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent[0]?.keepalive).toBe(false);
    expect(sent[0]?.patch.synopsis).toHaveLength(KEEPALIVE_LIMIT + 1);
  });

  it("keeps the failed save, reports it, and retries until it succeeds", async () => {
    const { sent, statuses, queue } = setup({ failTimes: 1 });
    queue.change("title", { title: "Keep me" }, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses.at(-1)).toMatchObject({ kind: "error", message: "Server is busy. Try again.", failing: true });
    expect(sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toEqual([{ patch: { title: "Keep me" }, keepalive: false }]);
    expect(statuses.at(-1)).toMatchObject({ kind: "saved", failing: false });
  });

  it("does not retry a draft that is not valid, and says it is not saved", async () => {
    const { sent, statuses, queue } = setup();
    queue.change("title", null, true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent).toHaveLength(0);
    expect(statuses.at(-1)).toMatchObject({ kind: "error", message: NOT_SAVED, failing: false });
  });

  it("says unsaved, then saving, then saved", async () => {
    const { statuses, queue } = setup();
    queue.change("title", { title: "A" });
    await vi.advanceTimersByTimeAsync(800);
    expect(statuses.map(({ kind }) => kind)).toEqual(["unsaved", "saving", "saved"]);
  });

  it("reports a draft that is not valid only once the field is left, and forgets it when it is fixed", async () => {
    const { sent, statuses, queue } = setup();
    queue.change("title", null);
    await vi.advanceTimersByTimeAsync(5000);
    expect(statuses.at(-1)).toMatchObject({ kind: "unsaved" });
    queue.commit("title");
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses.at(-1)).toMatchObject({ kind: "error", message: NOT_SAVED, failing: false });
    queue.change("title", { title: "Fixed" });
    expect(statuses.at(-1)).toMatchObject({ kind: "unsaved" });
    await vi.advanceTimersByTimeAsync(800);
    expect(sent).toHaveLength(1);
    expect(statuses.at(-1)).toMatchObject({ kind: "saved" });
  });

  it("tries a failed save again at once when asked, and only once", async () => {
    const { sent, statuses, queue } = setup({ failTimes: 1 });
    queue.change("title", { title: "Keep me" }, true);
    await vi.advanceTimersByTimeAsync(0);
    queue.retry();
    expect(statuses.at(-1)).toMatchObject({ kind: "saving" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent).toHaveLength(1);
    expect(statuses.at(-1)).toMatchObject({ kind: "saved" });
  });

  it("sends saves of one field in order, one after the other", async () => {
    const order: string[] = [];
    let release: () => void = () => {};
    const queue = createDraftQueue({
      debounceMs: 800,
      send: async (patch) => {
        order.push(`start ${JSON.stringify(patch)}`);
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        order.push(`end ${JSON.stringify(patch)}`);
      },
      onStatus: () => {},
    });
    queue.change("frontMatter.author", { frontMatter: { author: "A" } }, true);
    queue.change("frontMatter.copyright", { frontMatter: { author: "A", copyright: "C" } }, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual([`start {"frontMatter":{"author":"A"}}`]);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toHaveLength(3);
    expect(order[1]).toContain("end");
    expect(order[2]).toContain('"copyright":"C"');
    queue.dispose();
  });

  it("a retry sends only its own field, so a newer edit to another field survives", async () => {
    const server: Record<string, unknown> = {
      frontMatter: { author: "", copyright: "", dedication: "", acknowledgements: "" },
    };
    const sent: Patch[] = [];
    const statuses: QueueStatus[] = [];
    let failAuthor = true;
    const queue = createDraftQueue({
      debounceMs: 800,
      retryMs: 2000,
      send: async (patch) => {
        sent.push(patch);
        if (failAuthor && (patch.frontMatter as Record<string, unknown> | undefined)?.author !== undefined) {
          failAuthor = false;
          throw new Error("Server is busy. Try again.");
        }
        mergeInto(server, patch);
      },
      onStatus: (status) => statuses.push(status),
    });

    queue.change("frontMatter.author", fieldPatch("frontMatter.author", "Ann"), true);
    await vi.advanceTimersByTimeAsync(0);
    queue.change("frontMatter.copyright", fieldPatch("frontMatter.copyright", "Copyright 2026 Ann"), true);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2000);

    expect(sent[1]).toEqual({ frontMatter: { copyright: "Copyright 2026 Ann" } });
    expect(sent[2]).toEqual({ frontMatter: { author: "Ann" } });
    expect(server.frontMatter).toEqual({
      author: "Ann",
      copyright: "Copyright 2026 Ann",
      dedication: "",
      acknowledgements: "",
    });
    expect(statuses.at(-1)).toMatchObject({ kind: "saved", failing: false });
    queue.dispose();
  });

  it("sends within 5 seconds even while the writer keeps typing", async () => {
    const { sent, queue } = setup();
    for (let step = 1; step <= 10; step += 1) {
      queue.change("synopsis", { synopsis: `text ${step}` });
      await vi.advanceTimersByTimeAsync(500);
    }
    // 5000 ms have passed since the first edit: the longest wait has run out.
    expect(sent).toHaveLength(1);
    expect(sent[0]?.patch.synopsis).toBe("text 10");
    queue.dispose();
  });

  it("does not send early while typing is steady and under the longest wait", async () => {
    const { sent, queue } = setup();
    for (let step = 1; step <= 9; step += 1) {
      queue.change("synopsis", { synopsis: `text ${step}` });
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(sent).toHaveLength(0);
    queue.dispose();
  });

  it("flush sends the newest text at once, even while an older save of the same field is out", async () => {
    const answers: (() => void)[] = [];
    const requests: Patch[] = [];
    const queue = createDraftQueue({
      send: (patch) =>
        new Promise<void>((resolve) => {
          requests.push(patch);
          answers.push(resolve);
        }),
      onStatus: () => {},
    });
    queue.change("synopsis", { synopsis: "old" }, true);
    await vi.advanceTimersByTimeAsync(0);
    queue.change("synopsis", { synopsis: "newest" });
    queue.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(requests).toEqual([{ synopsis: "old" }, { synopsis: "newest" }]);
    queue.dispose();
  });

  it("if an older save lands after a newer one, the newest is sent again", async () => {
    const answers: (() => void)[] = [];
    const requests: { patch: Patch; keepalive: boolean }[] = [];
    const queue = createDraftQueue({
      send: (patch, options) =>
        new Promise<void>((resolve) => {
          requests.push({ patch, keepalive: options.keepalive });
          answers.push(resolve);
        }),
      onStatus: () => {},
    });
    queue.change("synopsis", { synopsis: "old" }, true);
    await vi.advanceTimersByTimeAsync(0);
    queue.change("synopsis", { synopsis: "newest" });
    queue.flush();
    await vi.advanceTimersByTimeAsync(0);
    answers[1]?.(); // the newest lands first
    await vi.advanceTimersByTimeAsync(0);
    answers[0]?.(); // the older one lands second and would overwrite it
    await vi.advanceTimersByTimeAsync(0);
    expect(requests.at(-1)).toEqual({ patch: { synopsis: "newest" }, keepalive: false });
    answers[2]?.();
    await vi.advanceTimersByTimeAsync(0);
    queue.dispose();
  });

  it("keeps a copy of each unsaved edit until the newest one is saved", async () => {
    const written: Patch[] = [];
    const cleared: string[] = [];
    const queue = createDraftQueue({
      send: async () => {},
      onStatus: () => {},
      keep: {
        write: (name, patch) => written.push({ [name]: patch }),
        clear: (name) => cleared.push(name),
      },
    });
    queue.change("title", { title: "Ann" });
    expect(written).toEqual([{ title: { title: "Ann" } }]);
    await vi.advanceTimersByTimeAsync(800);
    expect(cleared).toEqual(["title"]);
    queue.dispose();
  });
});
