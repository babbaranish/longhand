import { beforeEach, describe, expect, it, vi } from "vitest";

const updateEntry = vi.hoisted(() => vi.fn());
const createEntry = vi.hoisted(() => vi.fn());
vi.mock("@/server/session", () => ({ getUserId: async () => "writer" }));
vi.mock("@/server/env", () => ({ env: () => ({ APP_ORIGIN: "http://localhost:3210" }) }));
vi.mock("@/server/services/entries", async (original) => ({ ...(await original<object>()), updateEntry, createEntry }));

const { PATCH } = await import("@/app/api/entries/[id]/route");
const { POST } = await import("@/app/api/entries/route");
const id = "0b4ff1a4-6f0d-4f0e-9d27-0d3f4f7f5a11";
const request = (method: string, body: unknown) =>
  new Request("http://localhost:3210/api", { method, headers: { origin: "http://localhost:3210" }, body: JSON.stringify(body) });
const patch = (body: unknown) => PATCH(request("PATCH", body), { params: Promise.resolve({ id }) });

beforeEach(() => {
  updateEntry.mockReset().mockResolvedValue({});
  createEntry.mockReset().mockResolvedValue({});
});

describe("entries routes", () => {
  it("take the longest note the rules allow, in any script", async () => {
    const body = "海".repeat(200_000);
    expect((await patch({ body })).status).toBe(200);
    expect(updateEntry).toHaveBeenCalledWith("writer", id, { body });
    const created = await POST(request("POST", { kind: "note", projectId: id, body }), { params: Promise.resolve({}) });
    expect(created.status).toBe(200);
  });

  it("refuse more than 2 MB, and text over its own limit", async () => {
    expect((await patch({ body: "x".repeat(2 * 1024 * 1024) })).status).toBe(413);
    expect((await patch({ body: "x".repeat(200_001) })).status).toBe(400);
    expect(updateEntry).not.toHaveBeenCalled();
  });
});
