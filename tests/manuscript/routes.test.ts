import { beforeEach, describe, expect, it, vi } from "vitest";
import { toBase64 } from "@/lib/base64";
import { MAX_UPDATE_BYTES } from "@/lib/validation";

const syncDocument = vi.hoisted(() => vi.fn());
const restoreVersion = vi.hoisted(() => vi.fn());
vi.mock("@/server/session", () => ({ getUserId: async () => "writer" }));
vi.mock("@/server/env", () => ({ env: () => ({ APP_ORIGIN: "http://localhost:3210" }) }));
vi.mock("@/server/services/documents", () => ({ syncDocument }));
vi.mock("@/server/services/versions", () => ({ restoreVersion }));

const { POST } = await import("@/app/api/documents/[id]/sync/route");
const restore = await import("@/app/api/versions/[id]/restore/route");
const id = "0b4ff1a4-6f0d-4f0e-9d27-0d3f4f7f5a11";

const send = (post: typeof POST, body: unknown, nodeId = id) =>
  post(
    new Request("http://localhost:3210/api", {
      method: "POST",
      headers: { origin: "http://localhost:3210" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: nodeId }) },
  );

beforeEach(() => {
  syncDocument.mockReset().mockResolvedValue({
    update: new Uint8Array([7, 8]), revision: 3, wordCount: 10, projectWordCount: 20,
  });
});

describe("sync route", () => {
  it("passes bytes to the service and answers in base64", async () => {
    const response = await send(POST, { update: toBase64(new Uint8Array([1, 2, 3])), stateVector: "AA==", day: "2026-06-15" });
    expect(syncDocument).toHaveBeenCalledWith("writer", id, {
      update: new Uint8Array([1, 2, 3]), stateVector: new Uint8Array([0]), day: "2026-06-15",
    });
    expect(await response.json()).toEqual({ update: "Bwg=", revision: 3, wordCount: 10, projectWordCount: 20 });
  });

  it("passes on that the server is missing earlier edits", async () => {
    syncDocument.mockResolvedValue({ update: new Uint8Array(), revision: 1, wordCount: 0, projectWordCount: 0, resend: true });
    const response = await send(POST, { update: "", stateVector: "AA==", day: "2026-06-15" });
    expect(await response.json()).toMatchObject({ resend: true });
  });

  it("accepts the largest allowed update and refuses a larger one", async () => {
    const body = (size: number) => ({
      update: toBase64(new Uint8Array(size)), stateVector: toBase64(new Uint8Array(512 * 1024)), day: "2026-06-15",
    });
    expect((await send(POST, body(MAX_UPDATE_BYTES))).status).toBe(200);
    expect((await send(POST, body(MAX_UPDATE_BYTES + 1024 * 1024))).status).toBe(413);
  });

  it("refuses base64 of an impossible length and ids that are not ids", async () => {
    const good = { update: "", stateVector: "AA==", day: "2026-06-15" };
    expect((await send(POST, { ...good, update: "A" })).status).toBe(400);
    expect((await send(POST, good, "nope")).status).toBe(400);
    expect(syncDocument).not.toHaveBeenCalled();
  });
});

describe("restore route", () => {
  it("restores for the given day", async () => {
    expect((await send(restore.POST, { day: "2026-06-15" })).status).toBe(200);
    expect(restoreVersion).toHaveBeenCalledWith("writer", id, "2026-06-15");
    expect((await send(restore.POST, {})).status).toBe(400);
  });
});
