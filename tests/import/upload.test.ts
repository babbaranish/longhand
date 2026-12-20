import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IMPORT_PART_BYTES } from "@/lib/import-limits";
import { type Upload, uploadBackup } from "@/lib/import/upload";

const size = IMPORT_PART_BYTES + 5;
const file = new File([new Uint8Array(size)], "a.longhand");
const reply = (body: unknown, status = 200) => Response.json(body, { status });

/** Keeps bytes the way the server does. `drop` decides what happens to the nth part. */
function server(drop: (n: number) => "ok" | "lost" | "answer lost" = () => "ok") {
  const state = { received: 0, offsets: [] as number[], largest: 0 };
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    if (init.method === "POST") return reply({ id: "u1" });
    const offset = Number(new URL(path, "http://x").searchParams.get("offset"));
    const fate = drop(state.offsets.push(offset));
    if (fate === "lost") throw new TypeError("network");
    const part = init.body as Blob;
    state.largest = Math.max(state.largest, part.size);
    if (offset === state.received) state.received += part.size;
    if (fate === "answer lost") throw new TypeError("network");
    return reply({ received: state.received });
  });
  return state;
}
const send = async (upload: Upload = { id: null, received: 0 }, signal = new AbortController().signal) => {
  const progress: number[] = [];
  const result = uploadBackup(file, upload, signal, (received) => progress.push(received)).then((id) => ({ id }), (error: Error) => ({ error: error.message }));
  await vi.runAllTimersAsync();
  return { ...(await result), progress, upload };
};

describe("uploadBackup", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("sends parts within the limit and reports progress", async () => {
    const state = server();
    const sent = await send();
    expect(sent).toMatchObject({ id: "u1" });
    expect(sent.progress.at(-1)).toBe(size);
    expect(state.received).toBe(size);
    expect(state.largest).toBeLessThanOrEqual(IMPORT_PART_BYTES);
  });

  it("goes on from the server's offset after a lost part and after a lost answer", async () => {
    const state = server((n) => (n === 2 ? "lost" : n === 3 ? "answer lost" : "ok"));
    await expect(send()).resolves.toMatchObject({ id: "u1" });
    expect(state.received).toBe(size);
    expect(new Set(state.offsets).size).toBeLessThan(state.offsets.length);
  });

  it("gives up in the end, keeps its place, and goes on when asked again", async () => {
    server((n) => (n > 2 ? "lost" : "ok"));
    const failed = await send();
    expect(failed).toMatchObject({ error: expect.stringContaining("goes on from there") });
    const kept = failed.upload.received;
    const state = server();
    state.received = failed.upload.received;
    await expect(send(failed.upload)).resolves.toMatchObject({ id: "u1" });
    expect(state.offsets[0]).toBe(kept);
  });

  it("starts again when the server no longer has the upload", async () => {
    let gone = true;
    const state = server();
    const real = fetch;
    vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
      if (init.method !== "POST" && gone) {
        gone = false;
        return reply({ error: { code: "not_found", message: "gone" } }, 404);
      }
      return real(path, init);
    });
    await expect(send({ id: "old", received: 10 })).resolves.toMatchObject({ id: "u1" });
    expect(state.received).toBe(size);
  });

  it("passes on a refusal at once, and stops when cancelled", async () => {
    vi.stubGlobal("fetch", async () => reply({ error: { code: "invalid", message: "No." } }, 400));
    await expect(send()).resolves.toMatchObject({ error: "No." });
    await expect(send(undefined, AbortSignal.abort())).resolves.toMatchObject({ error: expect.stringMatching(/abort/i) });
  });
});
