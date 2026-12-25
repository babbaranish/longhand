import { ORIGIN } from "../auth/env";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accountExists, auth, removePasskey } from "@/server/auth";
import { type Db, schema } from "@/server/db";
import { redeemRecoveryCode, regenerateRecoveryCodes } from "@/server/services/recovery";
import { browser, softwarePasskey } from "../auth/authenticator";

// Runs only against a disposable test database. It needs to be the only account there, so it removes
// the writer account and every passkey, and must not run at the same time as another copy of itself.
describe.skipIf(!process.env.TEST_DATABASE_URL)("account", () => {
  const EMAIL = "writer@longhand.invalid";
  const CODE = "correct-horse-battery-staple";
  let pool: Pool;
  let testDb: Db;

  const clean = async () => {
    await testDb.delete(schema.passkey);
    await testDb.delete(schema.user).where(eq(schema.user.email, EMAIL));
    await testDb.delete(schema.rateLimit);
  };

  beforeAll(() => {
    pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    testDb = drizzle(pool, { schema });
    (globalThis as unknown as { longhandDb?: unknown }).longhandDb = testDb;
  });
  beforeEach(clean);
  afterAll(async () => {
    await clean();
    await pool.end();
  });

  type Browser = ReturnType<typeof browser>;
  const open = () => browser(auth().handler, ORIGIN);
  const begin = async (page: Browser) => {
    const { body } = await page.send("/setup/start", { name: "Writer", code: CODE });
    const options = await page.send(`/passkey/generate-register-options?context=${encodeURIComponent(body.token)}`);
    return softwarePasskey({ origin: ORIGIN }).create(options.body.challenge);
  };
  const finish = (page: Browser, response: unknown) =>
    page.send("/passkey/verify-registration", { response, createSession: true });

  const writers = () => testDb.$count(schema.user, eq(schema.user.email, EMAIL));
  const seed = () => testDb.insert(schema.user).values({ id: "writer", name: "Writer", email: EMAIL });
  const key = (id: string) => ({
    id,
    userId: "writer",
    publicKey: "x",
    credentialID: id,
    counter: 0,
    deviceType: "singleDevice",
    backedUp: false,
  });
  const login = (token: string) => ({ id: token, token, userId: "writer", expiresAt: new Date(Date.now() + 60_000) });

  it("creates one account when two setups finish at the same moment", async () => {
    expect(await accountExists()).toBe(false);
    const [one, two] = [open(), open()];
    const [first, second] = [await begin(one), await begin(two)];
    const done = await Promise.all([finish(one, first), finish(two, second)]);
    expect(done.filter((response) => response.status === 200)).toHaveLength(1);
    expect(await writers()).toBe(1);
    expect(await testDb.$count(schema.passkey)).toBe(1);
    expect(await accountExists()).toBe(true);
  });

  it("also lets only one setup reuse an account that lost its passkeys", async () => {
    await seed();
    const [one, two] = [open(), open()];
    const [first, second] = [await begin(one), await begin(two)];
    const done = await Promise.all([finish(one, first), finish(two, second)]);
    expect(done.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(await testDb.$count(schema.passkey)).toBe(1);
  });

  it("accepts a recovery code once, even when it is sent twice at the same moment", async () => {
    await seed();
    const [code] = await regenerateRecoveryCodes("writer");
    const tries = await Promise.all([redeemRecoveryCode(code), redeemRecoveryCode(code.toUpperCase())]);
    expect(tries.filter(Boolean)).toEqual(["writer"]);
    expect(await redeemRecoveryCode(code)).toBeNull();
  });

  it("stores hashes only, and a new set cancels the old one", async () => {
    await seed();
    const [old] = await regenerateRecoveryCodes("writer");
    await Promise.all([regenerateRecoveryCodes("writer"), regenerateRecoveryCodes("writer")]);
    expect(await redeemRecoveryCode(old)).toBeNull();
    const rows = await testDb.select().from(schema.recoveryCodes).where(eq(schema.recoveryCodes.userId, "writer"));
    expect(rows).toHaveLength(10);
    for (const row of rows) expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("signs in with a recovery code through the real endpoint", async () => {
    await seed();
    const [code] = await regenerateRecoveryCodes("writer");
    const page = open();
    expect((await page.send("/recovery/sign-in", { code: "0000-0000-0000-0000" })).status).toBe(401);
    expect((await page.send("/recovery/sign-in", { code })).status).toBe(200);
    expect((await page.send("/recovery/regenerate", {})).body.codes).toHaveLength(10);
    expect((await open().send("/recovery/regenerate", {})).status).toBe(401);
  });

  it("ends every other session when a recovery code is used, and none when one is refused", async () => {
    await seed();
    await testDb.insert(schema.session).values([login("lost-phone"), login("old-laptop")]);
    const [code] = await regenerateRecoveryCodes("writer");
    const tokens = async () =>
      (await testDb.select().from(schema.session).where(eq(schema.session.userId, "writer"))).map((row) => row.token);
    const page = open();
    expect((await page.send("/recovery/sign-in", { code: "0000-0000-0000-0000" })).status).toBe(401);
    expect(await tokens()).toHaveLength(2);
    expect((await page.send("/recovery/sign-in", { code })).status).toBe(200);
    expect(await tokens()).toHaveLength(1);
    expect((await page.send("/passkey/list-user-passkeys")).status).toBe(200);
  });

  it("removes a passkey through the real endpoint only while the sign-in is recent", async () => {
    await seed();
    const [code] = await regenerateRecoveryCodes("writer");
    const page = open();
    await page.send("/recovery/sign-in", { code });
    await testDb.insert(schema.passkey).values([key("a"), key("b")]);
    const age = (minutes: number) =>
      testDb.update(schema.session).set({ createdAt: new Date(Date.now() - minutes * 60_000) });
    await age(11);
    expect(await page.send("/passkey/remove", { id: "a" })).toMatchObject({ status: 403, body: { code: "SESSION_NOT_FRESH" } });
    expect(await testDb.$count(schema.passkey)).toBe(2);
    await age(9);
    expect((await page.send("/passkey/remove", { id: "a" })).status).toBe(200);
    expect((await page.send("/passkey/remove", { id: "b" })).status).toBe(409);
  });

  it("never deletes the last passkey, and deleting one signs out other devices", async () => {
    await seed();
    await testDb.insert(schema.passkey).values([key("a"), key("b")]);
    await testDb.insert(schema.session).values([login("here"), login("lost-phone")]);
    const removed = await Promise.allSettled([removePasskey("writer", "a", "here"), removePasskey("writer", "b", "here")]);
    expect(removed.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(await testDb.$count(schema.passkey)).toBe(1);
    const sessions = await testDb.select().from(schema.session).where(eq(schema.session.userId, "writer"));
    expect(sessions.map((row) => row.token)).toEqual(["here"]);
    await expect(removePasskey("writer", "missing", "here")).rejects.toThrow("could not be found");
  });

  it("creates one account when a password setup and a passkey setup finish together", async () => {
    const withPassword = () => open().send("/setup/password", { name: "Writer", code: CODE, password: "three quiet lamps" });
    for (const left of [false, true]) {
      await clean();
      if (left) await seed();
      const page = open();
      const response = await begin(page);
      const done = await Promise.all([finish(page, response), withPassword(), withPassword()]);
      expect(done.filter((answer) => answer.status === 200)).toHaveLength(1);
      expect(await writers()).toBe(1);
      expect((await testDb.$count(schema.passkey)) + (await testDb.$count(schema.account))).toBe(1);
      expect(await accountExists()).toBe(true);
    }
  });

  it("gives no session for an old password that is changed while it is being checked", async () => {
    const page = open();
    await page.send("/setup/password", { name: "Writer", code: CODE, password: "the old password" });
    const { password } = await auth().$context;
    const verify = password.verify;
    const spy = vi.spyOn(password, "verify").mockImplementationOnce(async (input) => {
      const right = await verify(input);
      expect((await page.send("/password/set", { password: "the new password" })).status).toBe(200);
      return right;
    });
    expect((await open().send("/password/sign-in", { password: "the old password" })).status).toBe(401);
    spy.mockRestore();
    expect(await testDb.$count(schema.session)).toBe(1);
    expect((await open().send("/password/sign-in", { password: "the new password" })).status).toBe(200);
  });

  it("does not change the password for a session that was ended meanwhile", async () => {
    const page = open();
    await page.send("/setup/password", { name: "Writer", code: CODE, password: "the old password" });
    const { password } = await auth().$context;
    const hash = password.hash;
    const spy = vi.spyOn(password, "hash").mockImplementationOnce(async (text) => {
      await testDb.delete(schema.session);
      return hash(text);
    });
    expect((await page.send("/password/set", { password: "a thief's password" })).status).toBe(401);
    spy.mockRestore();
    expect((await open().send("/password/sign-in", { password: "the old password" })).status).toBe(200);
  });

  it("keeps one password when two are saved at once, and then lets the last passkey go", async () => {
    await seed();
    const [code] = await regenerateRecoveryCodes("writer");
    const page = open();
    await page.send("/recovery/sign-in", { code });
    await testDb.insert(schema.passkey).values(key("a"));
    const saved = await Promise.all(["first password", "second password"].map((password) => page.send("/password/set", { password })));
    // The first one saved gives this browser a new session, so the other is refused.
    expect(saved.map((answer) => answer.status).sort()).toEqual([200, 401]);
    expect(await testDb.$count(schema.account)).toBe(1);
    expect((await page.send("/passkey/remove", { id: "a" })).status).toBe(200);
    expect(await accountExists()).toBe(true);
  });
});
