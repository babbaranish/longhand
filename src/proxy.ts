import { randomBytes } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { env } from "@/server/env";

export function contentSecurityPolicy(nonce: string, development: boolean): string {
  return [
    "default-src 'none'",
    // React needs eval for its development error stacks only.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${development ? " 'unsafe-eval'" : ""}`,
    `style-src-elem 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src 'self'${development ? " ws:" : ""}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** A page on another name that points at this machine (DNS rebinding) still sends its own name here. */
export function isAppHost(host: string | null, appOrigin: string): boolean {
  const app = new URL(appOrigin);
  const asked = host?.toLowerCase();
  return asked === app.host || asked === `${app.hostname}:${app.port || (app.protocol === "https:" ? 443 : 80)}`;
}

/** Not the login check: pages and routes look up the session themselves. Runs on every path, so no matcher. */
export function proxy(request: NextRequest) {
  if (!isAppHost(request.headers.get("host"), env().APP_ORIGIN)) {
    return new NextResponse("Open Longhand at its own address.", { status: 421 });
  }
  const { pathname } = request.nextUrl;
  // Built files keep their long caching, and API routes set their own headers, which these would replace.
  if (pathname.startsWith("/_next/static/") || pathname.startsWith("/api/")) return NextResponse.next();

  const policy = contentSecurityPolicy(randomBytes(16).toString("base64"), process.env.NODE_ENV === "development");
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
