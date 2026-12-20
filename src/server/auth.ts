import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { passkey as passkeys } from "@better-auth/passkey";
import { type BetterAuthOptions, type BetterAuthPlugin, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthEndpoint, createAuthMiddleware, freshSessionMiddleware, getSessionFromCtx } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { type Db, type Tx, db, schema } from "./db";
import { env } from "./env";
import { redeemRecoveryCode, regenerateRecoveryCodes } from "./services/recovery";

const HOUR = 60 * 60;
/** The only account. `user.email` is unique, so the database itself refuses a second one. */
const ONLY_EMAIL = "writer@longhand.invalid";
/** Stands in for the user id until a first passkey is verified. Real ids are 32 characters. */
const SETUP_USER = "setup";
const SETUP_MINUTES = 10;

/** `code: "LONGHAND"` tells the client that the message is written for the writer. */
const refuse = (status: "BAD_REQUEST" | "UNAUTHORIZED" | "NOT_FOUND" | "CONFLICT", message: string) =>
  new APIError(status, { message, code: "LONGHAND" });
const alreadySetUp = () => refuse("CONFLICT", "Longhand is already set up. Sign in with your passkey.");

/* ---- Setup code and token ---- */

const sha256 = (value: string) => createHash("sha256").update(value).digest();
/** Hashing first gives equal lengths, so neither the content nor the length leaks through timing. */
const sameSecret = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b));

export const matchesSetupCode = (code: string) => sameSecret(code.trim(), env().SETUP_CODE);

const signSetup = (payload: string) =>
  createHmac("sha256", env().AUTH_SECRET).update(`setup:${payload}`).digest("base64url");

/** Proof that the setup code was right. It travels in a query string, which the code itself must not. */
export function issueSetupToken(name: string): string {
  const until = Date.now() + SETUP_MINUTES * 60_000;
  const payload = Buffer.from(JSON.stringify({ name, until })).toString("base64url");
  return `${payload}.${signSetup(payload)}`;
}

export function readSetupToken(token: string | null | undefined): { name: string } | null {
  const [payload, signature] = token?.split(".") ?? [];
  if (!payload || !signature || !sameSecret(signature, signSetup(payload))) return null;
  const { name, until } = JSON.parse(Buffer.from(payload, "base64url").toString()) as { name: string; until: number };
  return Date.now() < until ? { name } : null;
}

const requireSetupToken = (token: string | null | undefined) => {
  const setup = readSetupToken(token);
  if (!setup) throw refuse("UNAUTHORIZED", "Setup took too long. Enter the setup code again.");
  return setup;
};

/* ---- Passkeys ---- */

/** For pages: whether setup has been finished. */
export async function accountExists(): Promise<boolean> {
  return (await db().select({ id: schema.passkey.id }).from(schema.passkey).limit(1)).length > 0;
}

const endOtherSessions = (executor: Db | Tx, userId: string, currentToken: string) =>
  executor
    .delete(schema.session)
    .where(and(eq(schema.session.userId, userId), ne(schema.session.token, currentToken)));

/** Deletes one of at least two passkeys and signs out every other device, which may be the lost one. */
export async function removePasskey(userId: string, passkeyId: string, currentToken: string): Promise<void> {
  const { passkey, user } = schema;
  await db().transaction(async (tx) => {
    // Locks the account so two requests at once cannot each remove one of the last two.
    await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for("update");
    const owned = await tx.select({ id: passkey.id }).from(passkey).where(eq(passkey.userId, userId));
    if (!owned.some((key) => key.id === passkeyId)) throw refuse("NOT_FOUND", "That passkey could not be found.");
    if (owned.length === 1) throw refuse("CONFLICT", "This is your only passkey. Add another one before removing it.");
    await tx.delete(passkey).where(and(eq(passkey.id, passkeyId), eq(passkey.userId, userId)));
    await endOtherSessions(tx, userId, currentToken);
  });
}

/* ---- Better Auth ---- */

/** Everything else Better Auth offers (passwords, email changes, session tokens) answers 404. */
const ENDPOINTS = new Set([
  "GET /passkey/generate-register-options",
  "POST /passkey/verify-registration",
  "GET /passkey/generate-authenticate-options",
  "POST /passkey/verify-authentication",
  "GET /passkey/list-user-passkeys",
  "POST /passkey/remove",
  "POST /setup/start",
  "POST /recovery/sign-in",
  "POST /recovery/regenerate",
  "POST /revoke-other-sessions",
  "POST /sign-out",
]);

export function isAllowedAuthRequest(request: Request): boolean {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith("/api/auth/")) return false;
  if (!ENDPOINTS.has(`${request.method} ${pathname.slice("/api/auth".length)}`)) return false;
  // Browsers say which site a request comes from. Without this, an image on any page could use up the shared limits.
  if ((request.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin") return false;
  // Better Auth checks the origin only when cookies are sent; signing in happens without any.
  return request.method === "GET" || request.headers.get("origin") === new URL(env().APP_ORIGIN).origin;
}

const longhand = () =>
  ({
    id: "longhand",
    endpoints: {
      startSetup: createAuthEndpoint(
        "/setup/start",
        { method: "POST", body: z.object({ name: z.string().trim().min(1).max(80), code: z.string().max(200) }) },
        async (ctx) => {
          if ((await ctx.context.adapter.count({ model: "passkey" })) > 0) throw alreadySetUp();
          if (!matchesSetupCode(ctx.body.code)) throw refuse("UNAUTHORIZED", "That setup code is not right. Paste only the part after SETUP_CODE=, without spaces.");
          return ctx.json({ token: issueSetupToken(ctx.body.name) });
        },
      ),
      signInWithRecoveryCode: createAuthEndpoint(
        "/recovery/sign-in",
        { method: "POST", body: z.object({ code: z.string().max(64) }) },
        async (ctx) => {
          const userId = await redeemRecoveryCode(ctx.body.code);
          const user = userId && (await ctx.context.internalAdapter.findUserById(userId));
          if (!user) throw refuse("UNAUTHORIZED", "That code did not work. Check it, or try one you have not used yet.");
          const session = await ctx.context.internalAdapter.createSession(user.id);
          await setSessionCookie(ctx, { session, user });
          // A code is used when a device is lost, and that device may still be signed in.
          await endOtherSessions(db(), user.id, session.token);
          return ctx.json({ ok: true });
        },
      ),
      regenerateRecoveryCodes: createAuthEndpoint(
        "/recovery/regenerate",
        { method: "POST", use: [freshSessionMiddleware] },
        async (ctx) => ctx.json({ codes: await regenerateRecoveryCodes(ctx.context.session.user.id) }),
      ),
      removePasskey: createAuthEndpoint(
        "/passkey/remove",
        { method: "POST", use: [freshSessionMiddleware], body: z.object({ id: z.string().max(64) }) },
        async (ctx) => {
          const { session, user } = ctx.context.session;
          await removePasskey(user.id, ctx.body.id, session.token);
          return ctx.json({ ok: true });
        },
      ),
    },
    hooks: {
      before: [
        {
          // First setup has no session yet and is guarded by its token instead.
          matcher: ({ path }) => path === "/passkey/generate-register-options" || path === "/passkey/verify-registration",
          handler: createAuthMiddleware(async (ctx) => {
            if (await getSessionFromCtx(ctx)) await freshSessionMiddleware(ctx);
          }),
        },
      ],
      after: [
        {
          // Signing in again to confirm makes a new session. The request still carries the one it replaces.
          matcher: ({ path }) => path === "/passkey/verify-authentication",
          handler: createAuthMiddleware(async (ctx) => {
            const { newSession, authCookies, secret, internalAdapter } = ctx.context;
            const previous = await ctx.getSignedCookie(authCookies.sessionToken.name, secret);
            if (newSession && previous && previous !== newSession.session.token) await internalAdapter.deleteSession(previous);
          }),
        },
      ],
    },
  }) satisfies BetterAuthPlugin;

const guess = { window: 5 * 60, max: 5 };
const ceremony = { window: 60, max: 10 };

const globalForWarning = globalThis as unknown as { longhandWarned?: boolean };

/** Cookies ignore ports, so a name shared with other local servers shares the session cookie too. */
function warnAboutSharedName({ origin, hostname }: URL) {
  const ip = isIP(hostname.replace(/^\[|\]$/g, "")) > 0;
  if (globalForWarning.longhandWarned || (hostname !== "localhost" && !ip)) return;
  globalForWarning.longhandWarned = true;
  console.warn(
    `APP_ORIGIN is ${origin}. Any other program served from ${hostname} also receives the Longhand sign-in cookie. ` +
      `${ip ? "Passkeys do not work at an IP address either. " : ""}Use http://longhand.localhost:3210 in .env.local instead.`,
  );
}

export function createAuth(database: BetterAuthOptions["database"]) {
  const address = new URL(env().APP_ORIGIN);
  const { origin, hostname, protocol } = address;
  warnAboutSharedName(address);
  return betterAuth({
    appName: "Longhand",
    baseURL: origin,
    trustedOrigins: [origin],
    secret: env().AUTH_SECRET,
    database,
    emailAndPassword: { enabled: false },
    socialProviders: {},
    telemetry: { enabled: false },
    // Twelve hours is a hard limit. Changing how the account is opened needs a sign-in from the last ten minutes.
    session: { expiresIn: 12 * HOUR, disableSessionRefresh: true, freshAge: 10 * 60, cookieCache: { enabled: false } },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 60,
      customRules: {
        "/setup/start": guess,
        "/recovery/sign-in": guess,
        "/recovery/regenerate": guess,
        "/passkey/generate-register-options": ceremony,
        "/passkey/verify-registration": ceremony,
        "/passkey/generate-authenticate-options": ceremony,
        "/passkey/verify-authentication": ceremony,
      },
    },
    advanced: {
      useSecureCookies: protocol === "https:",
      defaultCookieAttributes: { httpOnly: true, sameSite: "strict" },
      // No header is trusted for the address, so each limit is shared by all callers and cannot be dodged.
      ipAddress: { ipAddressHeaders: [] },
    },
    logger: {
      level: "error",
      // Database errors carry their parameters (tokens, keys) in the message and the extra arguments.
      log: (level, message, ...args) =>
        console[level]("auth", String(message).split("\nparams:")[0], (args[0] as Error | undefined)?.name ?? ""),
    },
    plugins: [
      passkeys({
        rpID: hostname,
        rpName: "Longhand",
        origin,
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        registration: {
          // With a session Better Auth uses its user; without one, only a setup token gets through.
          requireSession: false,
          resolveUser: async ({ ctx, context }) => {
            const { name } = requireSetupToken(context);
            if ((await ctx.context.adapter.count({ model: "passkey" })) > 0) throw alreadySetUp();
            return { id: SETUP_USER, name };
          },
          afterVerification: async ({ ctx, user, context }) => {
            if (user.id !== SETUP_USER) return;
            const { name } = requireSetupToken(context);
            // Better Auth wraps account, passkey and session in one transaction only when a session is asked for.
            if (!ctx.body.createSession) throw refuse("BAD_REQUEST", "Setup could not finish. Try again.");
            const { adapter, internalAdapter } = ctx.context;
            // Creating or renaming the row makes a second setup wait for this one. It then fails on the unique
            // email, or finds this one's passkey in the count below.
            const left = await internalAdapter.findUserByEmail(ONLY_EMAIL);
            const account = left
              ? await internalAdapter.updateUser(left.user.id, { name })
              : await internalAdapter.createUser({ name, email: ONLY_EMAIL }, { method: "passkey" });
            if ((await adapter.count({ model: "passkey" })) > 0) throw alreadySetUp();
            return { userId: account.id };
          },
        },
      }),
      longhand(),
    ],
  });
}

let cached: ReturnType<typeof createAuth> | undefined;

/** Created on first use so that `next build` works without settings. */
export function auth() {
  return (cached ??= createAuth(drizzleAdapter(db(), { provider: "pg", schema, transaction: true })));
}
