import { ORIGIN } from "./env";
import { describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/auth/[...all]/route";
import { auth, isAllowedAuthRequest } from "@/server/auth";

const ALLOWED = [
  "GET /passkey/generate-authenticate-options",
  "GET /passkey/generate-register-options",
  "GET /passkey/list-user-passkeys",
  "GET /password/status",
  "POST /passkey/remove",
  "POST /passkey/verify-authentication",
  "POST /passkey/verify-registration",
  "POST /password/set",
  "POST /password/sign-in",
  "POST /recovery/regenerate",
  "POST /recovery/sign-in",
  "POST /revoke-other-sessions",
  "POST /setup/password",
  "POST /setup/start",
  "POST /sign-out",
];

const request = (method: string, path: string, origin: string | null = ORIGIN) =>
  new Request(`${ORIGIN}/api/auth${path}`, { method, headers: origin ? { origin } : {} });

describe("auth endpoints", () => {
  it("exposes only passkeys, its own password sign-in, setup, recovery and sign-out out of everything Better Auth has", () => {
    const endpoints = Object.values(auth().api) as { path?: string; options?: { method?: string | string[] } }[];
    const all = endpoints.flatMap(({ path, options }) =>
      path ? [options?.method ?? "GET"].flat().map((method) => `${method} ${path}`) : [],
    );
    expect(all.length).toBeGreaterThan(25);
    const open = all.filter((entry) => {
      const [method, path] = entry.split(" ");
      return isAllowedAuthRequest(request(method, path));
    });
    expect(open.sort()).toEqual(ALLOWED);
  });

  it.each([
    ["POST", "/sign-up/email"],
    ["POST", "/sign-in/email"],
    ["POST", "/sign-in/social"],
    ["POST", "/change-email"],
    ["POST", "/update-user"],
    ["POST", "/delete-user"],
    ["POST", "/set-password"],
    ["POST", "/request-password-reset"],
    ["POST", "/passkey/delete-passkey"],
    ["GET", "/get-session"],
    ["GET", "/list-sessions"],
    ["GET", "/callback/google"],
    ["POST", "/sign-out/"],
    ["POST", "//sign-up/email"],
    ["POST", "/passkey/../sign-up/email"],
    ["POST", "/sign-up%2Femail"],
  ])("answers %s %s with 404", async (method, path) => {
    const response = await (method === "GET" ? GET : POST)(request(method, path));
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it.each([
    ["cross-site", false],
    ["same-site", false],
    ["none", false],
    ["same-origin", true],
    [null, true],
  ])("lets a page marked %s start a passkey prompt: %s", (site, allowed) => {
    const headers: Record<string, string> = site ? { "sec-fetch-site": site } : {};
    const url = `${ORIGIN}/api/auth/passkey/generate-authenticate-options`;
    expect(isAllowedAuthRequest(new Request(url, { headers }))).toBe(allowed);
  });

  it.each([
    [200, '"cache"'],
    [500, null],
  ])("clears cached pages, and never stored text, when sign-out answers %s", async (status, value) => {
    const spy = vi.spyOn(auth(), "handler").mockResolvedValue(Response.json({}, { status }));
    expect((await POST(request("POST", "/sign-out"))).headers.get("clear-site-data")).toBe(value);
    expect((await POST(request("POST", "/recovery/regenerate"))).headers.get("clear-site-data")).toBeNull();
    spy.mockRestore();
  });

  it("refuses writes that did not come from the app's own address", () => {
    expect(isAllowedAuthRequest(request("POST", "/sign-out", "https://evil.example"))).toBe(false);
    expect(isAllowedAuthRequest(request("POST", "/sign-out", null))).toBe(false);
    expect(isAllowedAuthRequest(request("POST", "/recovery/sign-in", "null"))).toBe(false);
  });

  it("keeps the session token in the cookie and out of the answer", async () => {
    const headers = new Headers([["set-cookie", "a=1; HttpOnly"], ["set-cookie", "b=2; HttpOnly"]]);
    const spy = vi.spyOn(auth(), "handler").mockResolvedValue(Response.json({ session: { token: "secret" } }, { headers }));
    const response = await POST(request("POST", "/passkey/verify-authentication"));
    expect(await response.json()).toEqual({ ok: true });
    expect(response.headers.getSetCookie()).toEqual(["a=1; HttpOnly", "b=2; HttpOnly"]);
    spy.mockRestore();
  });

  it("keeps Better Auth's email and password pages, social sign-in, telemetry and the session cookie cache off", () => {
    const { options } = auth();
    expect(options.emailAndPassword?.enabled).toBe(false);
    expect(Object.keys(options.socialProviders ?? {})).toEqual([]);
    expect(options.telemetry?.enabled).toBe(false);
    expect(options.session?.cookieCache?.enabled).toBe(false);
    expect(options.trustedOrigins).toEqual([ORIGIN]);
  });

  it("answers a failed write without printing what it tried to save", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { adapter } = await auth().$context;
    vi.spyOn(adapter, "count").mockRejectedValue(new Error("Failed query: insert into account\nparams: secret-hash"));
    const response = await POST(
      new Request(`${ORIGIN}/api/auth/setup/password`, {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ name: "A", code: "x", password: "long enough password" }),
      }),
    );
    expect(response.status).toBe(500);
    const printed = spy.mock.calls.flat().map((part) => (part instanceof Error ? part.message + part.stack : String(part)));
    expect(printed.join()).not.toContain("secret-hash");
    expect(await response.text()).not.toContain("secret-hash");
    vi.restoreAllMocks();
  });

  it("logs database errors without their parameters", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const message = "Failed query: insert into session\nparams: secret-token";
    auth().options.logger!.log!("error", message, new Error(message));
    expect(JSON.stringify(spy.mock.calls)).toContain("Failed query");
    expect(JSON.stringify(spy.mock.calls)).not.toContain("secret-token");
    spy.mockRestore();
  });
});
