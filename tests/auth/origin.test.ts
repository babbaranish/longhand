import { ORIGIN } from "./env";
import { memoryAdapter } from "better-auth/adapters/memory";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Settings are read once, so each case loads the modules again. */
async function start(origin?: string) {
  vi.resetModules();
  vi.stubEnv("APP_ORIGIN", origin);
  delete (globalThis as { longhandWarned?: boolean }).longhandWarned;
  const { env } = await import("@/server/env");
  const { createAuth } = await import("@/server/auth");
  return { env: env(), options: createAuth(memoryAdapter({})).options };
}

describe("the app's address", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("defaults to a name of its own, so other servers on localhost never get the session cookie", async () => {
    const { env, options } = await start(undefined);
    expect(env.APP_ORIGIN).toBe(ORIGIN);
    expect(ORIGIN).toBe("http://longhand.localhost:3210");
    expect(options.trustedOrigins).toEqual([ORIGIN]);
    expect(options.advanced?.useSecureCookies).toBe(false);
    expect(options.plugins?.find((plugin) => plugin.id === "passkey")?.options).toMatchObject({
      rpID: "longhand.localhost",
      origin: ORIGIN,
    });
    expect(console.warn).not.toHaveBeenCalled();
  });

  it.each(["http://localhost:3210", "http://127.0.0.1:3210", "http://[::1]:3210"])(
    "still starts at %s, with one warning",
    async (origin) => {
      const { options } = await start(origin);
      expect(options.trustedOrigins).toEqual([origin]);
      expect(console.warn).toHaveBeenCalledTimes(1);
      expect(vi.mocked(console.warn).mock.calls[0][0]).toContain("http://longhand.localhost:3210");
    },
  );

  it("uses secure cookies and no warning on an https name", async () => {
    const { options } = await start("https://desk.tail1234.ts.net");
    expect(options.advanced?.useSecureCookies).toBe(true);
    expect(console.warn).not.toHaveBeenCalled();
  });
});
