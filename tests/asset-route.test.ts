import { expect, it, vi } from "vitest";

vi.mock("@/server/services/assets", () => ({ readAsset: async () => ({ bytes: new Uint8Array([1]), mime: "image/webp" }) }));
vi.mock("@/server/http", async (original) => ({
  ...(await original<typeof import("@/server/http")>()),
  withUser: (handler: (context: unknown) => unknown) => () => handler({ userId: "u1", params: { id: "a1" } }),
}));

it("keeps no copy of an image in the browser, where it would outlive signing out", async () => {
  const { GET } = await import("@/app/api/assets/[id]/route");
  const response = await (GET as unknown as () => Promise<Response>)();
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.headers.get("Content-Security-Policy")).toBe("default-src 'none'; sandbox");
});
