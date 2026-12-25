import { ORIGIN } from "./env";
import { memoryAdapter } from "better-auth/adapters/memory";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuth, issueSetupToken, matchesSetupCode, readSetupToken } from "@/server/auth";
import { browser, softwarePasskey } from "./authenticator";

const CODE = "correct-horse-battery-staple";
type Row = Record<string, unknown>;
let data: Record<"user" | "session" | "account" | "verification" | "passkey" | "rateLimit", Row[]>;
let open: () => ReturnType<typeof browser>;

beforeEach(() => {
  data = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [] };
  const auth = createAuth(memoryAdapter(data));
  open = () => browser(auth.handler, ORIGIN);
});

type Browser = ReturnType<typeof browser>;

/** Runs setup up to the point where the browser would ask for a fingerprint. */
async function begin(page: Browser, name = "Maren") {
  const started = await page.send("/setup/start", { name, code: CODE });
  expect(started.status).toBe(200);
  const options = await page.send(`/passkey/generate-register-options?context=${encodeURIComponent(started.body.token)}`);
  expect(options.status).toBe(200);
  return options.body.challenge as string;
}

const finish = (page: Browser, response: unknown, extra: object = { createSession: true }) =>
  page.send("/passkey/verify-registration", { response, name: "Mac", ...extra });

describe("setup code", () => {
  it("accepts only the exact code, ignoring spaces around it", () => {
    expect(matchesSetupCode(CODE)).toBe(true);
    expect(matchesSetupCode(` ${CODE}\n`)).toBe(true);
    expect(matchesSetupCode(CODE.slice(0, -1))).toBe(false);
    expect(matchesSetupCode(`${CODE}x`)).toBe(false);
    expect(matchesSetupCode("")).toBe(false);
  });
});

describe("setup token", () => {
  it("carries the name until it expires", () => {
    const token = issueSetupToken("Zoë");
    expect(readSetupToken(token)).toEqual({ name: "Zoë" });
    vi.useFakeTimers({ now: Date.now() + 11 * 60_000 });
    expect(readSetupToken(token)).toBeNull();
    vi.useRealTimers();
  });

  it("refuses anything it did not sign", () => {
    const [payload, signature] = issueSetupToken("A").split(".");
    const forged = Buffer.from(JSON.stringify({ name: "B", until: Date.now() + 1e9 })).toString("base64url");
    expect(readSetupToken(`${forged}.${signature}`)).toBeNull();
    expect(readSetupToken(payload)).toBeNull();
    expect(readSetupToken(null)).toBeNull();
    expect(readSetupToken("")).toBeNull();
  });
});

describe("first run", () => {
  it("creates the account, one passkey and a signed-in session together", async () => {
    const page = open();
    const done = await finish(page, softwarePasskey({ origin: ORIGIN }).create(await begin(page)));
    expect(done.status).toBe(200);
    expect(data.user).toHaveLength(1);
    expect(data.user[0].name).toBe("Maren");
    expect(data.passkey).toHaveLength(1);
    expect(data.passkey[0]).toMatchObject({ userId: data.user[0].id, name: "Mac" });
    const cookie = done.headers.getSetCookie().find((line) => line.includes("session_token"))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Max-Age=43200/i);
    expect(cookie).not.toMatch(/Secure/i);
  });

  it("refuses a wrong code and says nothing is set up", async () => {
    const refused = await open().send("/setup/start", { name: "Maren", code: "wrong-wrong-wrong-wrong" });
    expect(refused.status).toBe(401);
    expect(data.user).toHaveLength(0);
  });

  it("refuses to start a passkey without a setup token", async () => {
    expect((await open().send("/passkey/generate-register-options")).status).toBe(401);
    expect((await open().send("/passkey/generate-register-options?context=nope")).status).toBe(401);
  });

  it("leaves nothing behind when abandoned, and can be repeated", async () => {
    const page = open();
    await begin(page, "First try");
    expect(data.user).toHaveLength(0);
    const done = await finish(page, softwarePasskey({ origin: ORIGIN }).create(await begin(page, "Second try")));
    expect(done.status).toBe(200);
    expect(data.user.map((user) => user.name)).toEqual(["Second try"]);
  });

  it("refuses to run without a session, because the account would not be created atomically", async () => {
    const page = open();
    const refused = await finish(page, softwarePasskey({ origin: ORIGIN }).create(await begin(page)), {});
    expect(refused.status).toBe(400);
    expect(data.user).toHaveLength(0);
    expect(data.passkey).toHaveLength(0);
  });

  it("refuses a passkey that did not check the person", async () => {
    const page = open();
    const refused = await finish(page, softwarePasskey({ origin: ORIGIN, verified: false }).create(await begin(page)));
    expect(refused.status).toBe(400);
    expect(data.user).toHaveLength(0);
  });

  it("refuses a passkey made on another site", async () => {
    const page = open();
    const refused = await finish(page, softwarePasskey({ origin: "http://localhost:9999" }).create(await begin(page)));
    expect(refused.status).toBe(400);
    expect(data.user).toHaveLength(0);
  });

  it("lets only one of two started setups finish", async () => {
    const [one, two] = [open(), open()];
    const [first, second] = [await begin(one, "One"), await begin(two, "Two")];
    expect((await finish(one, softwarePasskey({ origin: ORIGIN }).create(first))).status).toBe(200);
    expect((await finish(two, softwarePasskey({ origin: ORIGIN }).create(second))).status).toBe(409);
    expect(data.user.map((user) => user.name)).toEqual(["One"]);
    expect(data.passkey).toHaveLength(1);
    expect(data.session).toHaveLength(1);
    expect((await two.send("/setup/start", { name: "Two", code: CODE })).status).toBe(409);
  });
});

describe("after setup", () => {
  it("signs in with the passkey, and only with user verification", async () => {
    const key = softwarePasskey({ origin: ORIGIN });
    const page = open();
    await finish(page, key.create(await begin(page)));

    const later = open();
    const { body } = await later.send("/passkey/generate-authenticate-options");
    expect(body.userVerification).toBe("required");
    expect((await later.send("/passkey/verify-authentication", { response: key.get(body.challenge) })).status).toBe(200);
    expect([...later.cookies.keys()].some((name) => name.includes("session_token"))).toBe(true);
  });

  it("adds another passkey for the signed-in writer but not for a stranger", async () => {
    const page = open();
    await finish(page, softwarePasskey({ origin: ORIGIN }).create(await begin(page)));
    const options = await page.send("/passkey/generate-register-options?name=Phone");
    const added = await finish(page, softwarePasskey({ origin: ORIGIN }).create(options.body.challenge), {});
    expect(added.status).toBe(200);
    expect(data.passkey.map((key) => key.userId)).toEqual([data.user[0].id, data.user[0].id]);

    const stranger = open();
    const token = encodeURIComponent(issueSetupToken("Stranger"));
    expect((await stranger.send(`/passkey/generate-register-options?context=${token}`)).status).toBe(409);
  });

  it("limits guesses at the setup code, whatever address the caller claims", async () => {
    const page = open();
    const statuses = [];
    for (let i = 0; i < 6; i++) {
      const claim = { "x-forwarded-for": `203.0.113.${i}` };
      statuses.push((await page.send("/setup/start", { name: "A", code: "x" }, claim)).status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });
});

describe("sessions", () => {
  const MINUTE = 60_000;
  const later = (minutes: number) => vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + minutes * MINUTE });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function signedIn() {
    const key = softwarePasskey({ origin: ORIGIN });
    const page = open();
    await finish(page, key.create(await begin(page)));
    const confirm = async (as = page) => {
      const { body } = await as.send("/passkey/generate-authenticate-options");
      return as.send("/passkey/verify-authentication", { response: key.get(body.challenge) });
    };
    return { page, confirm };
  }

  it("end after twelve hours, however much they are used", async () => {
    const { page } = await signedIn();
    const start = Date.now();
    for (const hours of [2, 6, 11.9]) {
      vi.useFakeTimers({ toFake: ["Date"], now: start + hours * 60 * MINUTE });
      const used = await page.send("/passkey/list-user-passkeys");
      expect(used.status).toBe(200);
      expect(used.headers.getSetCookie()).toEqual([]);
    }
    vi.useFakeTimers({ toFake: ["Date"], now: start + 12.1 * 60 * MINUTE });
    expect((await page.send("/passkey/list-user-passkeys")).status).toBe(401);
  });

  it("must be under ten minutes old to change how the account is opened", async () => {
    const { page } = await signedIn();
    later(11);
    const refused = { status: 403, body: { code: "SESSION_NOT_FRESH" } };
    expect(await page.send("/passkey/generate-register-options?name=Phone")).toMatchObject(refused);
    expect(await page.send("/recovery/regenerate", {})).toMatchObject(refused);
    expect(await page.send("/passkey/remove", { id: data.passkey[0].id })).toMatchObject(refused);
    expect(data.passkey).toHaveLength(1);
  });

  it("are checked again when the new passkey comes back", async () => {
    const { page } = await signedIn();
    later(9);
    const options = await page.send("/passkey/generate-register-options?name=Phone");
    expect(options.status).toBe(200);
    later(2);
    const late = await finish(page, softwarePasskey({ origin: ORIGIN }).create(options.body.challenge), {});
    expect(late).toMatchObject({ status: 403, body: { code: "SESSION_NOT_FRESH" } });
    expect(data.passkey).toHaveLength(1);
  });

  it("are replaced, not added to, when the writer confirms with a passkey", async () => {
    const { page, confirm } = await signedIn();
    const elsewhere = open();
    await confirm(elsewhere);
    const [old, other] = data.session.map((session) => session.token);
    later(11);
    expect((await confirm()).status).toBe(200);
    const tokens = data.session.map((session) => session.token);
    expect(tokens).toHaveLength(2);
    expect(tokens).not.toContain(old);
    expect(tokens).toContain(other);
    expect((await page.send("/passkey/generate-register-options?name=Phone")).status).toBe(200);
    expect((await elsewhere.send("/passkey/list-user-passkeys")).status).toBe(200);
  });

  it("stay as they were when the confirmation fails", async () => {
    const { page } = await signedIn();
    const { body } = await page.send("/passkey/generate-authenticate-options");
    const stranger = softwarePasskey({ origin: ORIGIN }).get(body.challenge);
    expect((await page.send("/passkey/verify-authentication", { response: stranger })).status).toBe(401);
    expect((await page.send("/passkey/list-user-passkeys")).status).toBe(200);
  });

  it("on other devices can be ended at once", async () => {
    const { page, confirm } = await signedIn();
    const elsewhere = open();
    await confirm(elsewhere);
    expect((await page.send("/revoke-other-sessions", {})).status).toBe(200);
    expect((await elsewhere.send("/passkey/list-user-passkeys")).status).toBe(401);
    expect((await page.send("/passkey/list-user-passkeys")).status).toBe(200);
  });
});

describe("password", () => {
  const PASSWORD = "three quiet lamps";
  const setUp = (page: Browser, password = PASSWORD, code = CODE) => page.send("/setup/password", { name: "Maren", code, password });
  const later = (minutes: number) => vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + minutes * 60_000 });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sets up the account without a passkey, and stores only a hash", async () => {
    const page = open();
    const done = await setUp(page);
    expect(done).toMatchObject({ status: 200, body: { ok: true } });
    expect(done.headers.getSetCookie().join()).toMatch(/session_token.*HttpOnly.*SameSite=Strict/i);
    expect(data.user).toHaveLength(1);
    expect(data.account).toHaveLength(1);
    expect(JSON.stringify(data)).not.toContain(PASSWORD);
    expect((await page.send("/password/status")).body).toEqual({ set: true });
  });

  it("needs the setup code and a long enough password", async () => {
    expect((await setUp(open(), PASSWORD, "wrong")).status).toBe(401);
    expect((await setUp(open(), "short")).status).toBe(400);
    expect(data.user).toHaveLength(0);
  });

  it("closes both ways of setting up once either is used", async () => {
    await setUp(open());
    expect((await setUp(open(), "another password")).status).toBe(409);
    expect((await open().send("/setup/start", { name: "B", code: CODE })).status).toBe(409);
    const token = encodeURIComponent(issueSetupToken("B"));
    expect((await open().send(`/passkey/generate-register-options?context=${token}`)).status).toBe(409);
  });

  it("does not let a password setup follow a passkey setup, or a started passkey setup follow a password", async () => {
    const page = open();
    const response = softwarePasskey({ origin: ORIGIN }).create(await begin(page));
    await setUp(open());
    expect((await finish(page, response)).status).toBe(409);
    expect(data.passkey).toHaveLength(0);
  });

  it("signs in with the right password only, and keeps the token out of the answer", async () => {
    await setUp(open());
    const page = open();
    expect((await page.send("/password/sign-in", { password: "three quiet lamp" })).status).toBe(401);
    expect((await page.send("/passkey/list-user-passkeys")).status).toBe(401);
    expect(await page.send("/password/sign-in", { password: PASSWORD })).toMatchObject({ status: 200, body: { ok: true } });
    expect((await page.send("/passkey/list-user-passkeys")).status).toBe(200);
  });

  it("limits guesses, whatever address the caller claims", async () => {
    await setUp(open());
    const statuses = [];
    for (let i = 0; i < 6; i++) {
      const claim = { "x-forwarded-for": `203.0.113.${i}` };
      statuses.push((await open().send("/password/sign-in", { password: "not this one" }, claim)).status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it("can be added to a passkey account, and both then work", async () => {
    const key = softwarePasskey({ origin: ORIGIN });
    const page = open();
    await finish(page, key.create(await begin(page)));
    expect((await page.send("/password/status")).body).toEqual({ set: false });
    expect((await open().send("/password/sign-in", { password: PASSWORD })).status).toBe(401);
    expect((await page.send("/password/set", { password: PASSWORD })).status).toBe(200);
    expect((await open().send("/password/sign-in", { password: PASSWORD })).status).toBe(200);
    const other = open();
    const { body } = await other.send("/passkey/generate-authenticate-options");
    expect((await other.send("/passkey/verify-authentication", { response: key.get(body.challenge) })).status).toBe(200);
  });

  it("can be changed only by a recent sign-in, which ends the other sessions and the old password", async () => {
    const page = open();
    await setUp(page);
    const elsewhere = open();
    await elsewhere.send("/password/sign-in", { password: PASSWORD });
    expect((await open().send("/password/set", { password: "a stranger's own" })).status).toBe(401);
    later(11);
    const change = () => page.send("/password/set", { password: "four louder lamps" });
    expect(await change()).toMatchObject({ status: 403, body: { code: "SESSION_NOT_FRESH" } });
    expect((await page.send("/password/sign-in", { password: PASSWORD })).status).toBe(200);
    expect(data.session).toHaveLength(2);
    expect((await change()).status).toBe(200);
    expect(data.account).toHaveLength(1);
    expect(data.session).toHaveLength(1);
    expect((await page.send("/passkey/list-user-passkeys")).status).toBe(200);
    expect((await elsewhere.send("/passkey/list-user-passkeys")).status).toBe(401);
    expect((await open().send("/password/sign-in", { password: PASSWORD })).status).toBe(401);
  });
});
