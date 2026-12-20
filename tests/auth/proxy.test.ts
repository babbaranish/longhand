import { ORIGIN } from "./env";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, isAppHost, proxy } from "@/proxy";

const directives = (policy: string) =>
  Object.fromEntries(policy.split("; ").map((part) => [part.split(" ")[0], part.split(" ").slice(1)]));

describe("content security policy", () => {
  it("allows only this app, with a nonce for scripts and styles", () => {
    expect(directives(contentSecurityPolicy("abc", false))).toEqual({
      "default-src": ["'none'"],
      "script-src": ["'self'", "'nonce-abc'", "'strict-dynamic'", "'wasm-unsafe-eval'"],
      "style-src-elem": ["'self'", "'nonce-abc'"],
      "style-src-attr": ["'unsafe-inline'"],
      "img-src": ["'self'", "blob:", "data:"],
      "font-src": ["'self'"],
      "connect-src": ["'self'"],
      "worker-src": ["'self'", "blob:"],
      "manifest-src": ["'self'"],
      "form-action": ["'self'"],
      "base-uri": ["'none'"],
      "object-src": ["'none'"],
      "frame-ancestors": ["'none'"],
    });
  });

  it("loosens eval and websockets only in development", () => {
    const dev = directives(contentSecurityPolicy("abc", true));
    expect(dev["script-src"]).toContain("'unsafe-eval'");
    expect(dev["connect-src"]).toEqual(["'self'", "ws:"]);
  });
});

describe("host check", () => {
  it.each([
    ["localhost:3210", true],
    ["LOCALHOST:3210", true],
    ["localhost", false],
    ["localhost:80", false],
    ["127.0.0.1:3210", false],
    ["evil.example:3210", false],
    ["localhost:3210.evil.example", false],
    ["localhost:3210@evil.example", false],
    ["", false],
    [null, false],
  ])("%s", (host, allowed) => {
    expect(isAppHost(host, "http://localhost:3210")).toBe(allowed);
  });

  it.each([
    ["longhand.localhost:3210", true],
    ["localhost:3210", false],
    ["other.localhost:3210", false],
  ])("%s for the default address", (host, allowed) => {
    expect(isAppHost(host, ORIGIN)).toBe(allowed);
  });

  it("accepts an https name with or without its default port", () => {
    expect(isAppHost("desk.tail1234.ts.net", "https://desk.tail1234.ts.net")).toBe(true);
    expect(isAppHost("desk.tail1234.ts.net:443", "https://desk.tail1234.ts.net")).toBe(true);
    expect(isAppHost("desk.tail1234.ts.net:80", "https://desk.tail1234.ts.net")).toBe(false);
  });
});

describe("proxy", () => {
  const visit = (path: string, host = "longhand.localhost:3210") =>
    proxy(new NextRequest(`${ORIGIN}${path}`, { headers: { host } }));

  it.each(["/", "/api/projects", "/api/auth/sign-out", "/_next/static/chunks/a.js", "/favicon.ico"])(
    "refuses %s for another host",
    (path) => {
      const response = visit(path, "evil.example");
      expect(response.status).toBe(421);
      expect(response.headers.get("x-middleware-next")).toBeNull();
    },
  );

  it("gives each page its own nonce and keeps it out of caches", () => {
    const [one, two] = [visit("/sign-in"), visit("/sign-in")];
    const policy = one.headers.get("content-security-policy")!;
    expect(policy).toMatch(/'nonce-[A-Za-z0-9+/=]{20,}'/);
    expect(policy).not.toBe(two.headers.get("content-security-policy"));
    expect(one.headers.get("cache-control")).toBe("private, no-store");
    // Next reads the nonce from the request it renders.
    expect(one.headers.get("x-middleware-request-content-security-policy")).toBe(policy);
  });

  it.each(["/_next/static/chunks/a.js", "/api/assets/1"])("leaves the headers of %s to whoever serves it", (path) => {
    const response = visit(path);
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("cache-control")).toBeNull();
    expect(response.headers.get("content-security-policy")).toBeNull();
  });
});
