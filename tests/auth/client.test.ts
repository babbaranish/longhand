import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ $fetch: vi.fn(), passkey: { addPasskey: vi.fn() }, signIn: { passkey: vi.fn() } }));
vi.mock("better-auth/client", () => ({ createAuthClient: () => fake }));

import { addPasskey, deletePasskey, onConfirmNeeded, regenerateRecoveryCodes, signOutOtherDevices } from "@/lib/auth-client";

const ok = (data: unknown = {}) => ({ data, error: null });
const stale = { data: null, error: { status: 403, code: "SESSION_NOT_FRESH" } };
const closed = { data: null, error: { status: 400, code: "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY" } };

beforeEach(() => {
  vi.resetAllMocks();
  fake.signIn.passkey.mockResolvedValue(ok());
});

describe("changes that need a recent sign-in", () => {
  it("do not ask again when the session is recent", async () => {
    fake.$fetch.mockResolvedValue(ok({ codes: ["a"] }));
    expect(await regenerateRecoveryCodes()).toEqual(["a"]);
    expect(fake.signIn.passkey).not.toHaveBeenCalled();
  });

  it("ask for the passkey once, then carry on", async () => {
    fake.$fetch.mockResolvedValueOnce(stale).mockResolvedValueOnce(ok({ codes: ["a"] }));
    expect(await regenerateRecoveryCodes()).toEqual(["a"]);
    fake.$fetch.mockResolvedValueOnce(stale).mockResolvedValueOnce(ok());
    await deletePasskey("1");
    fake.passkey.addPasskey.mockResolvedValueOnce(stale).mockResolvedValueOnce(ok());
    await addPasskey("Phone");
    expect(fake.signIn.passkey).toHaveBeenCalledTimes(3);
  });

  it("never ask twice", async () => {
    fake.$fetch.mockResolvedValue(stale);
    await expect(deletePasskey("1")).rejects.toMatchObject({ code: "forbidden" });
    expect(fake.signIn.passkey).toHaveBeenCalledTimes(1);
    expect(fake.$fetch).toHaveBeenCalledTimes(2);
  });

  it("change nothing and say so when the prompt is closed", async () => {
    fake.$fetch.mockResolvedValue(stale);
    fake.signIn.passkey.mockResolvedValue(closed);
    await expect(deletePasskey("1")).rejects.toMatchObject({
      code: "forbidden",
      message: expect.stringContaining("Nothing was changed"),
    });
    expect(fake.$fetch).toHaveBeenCalledTimes(1);
  });

  it("tell the writer to press again when the browser will not open a second prompt", async () => {
    fake.passkey.addPasskey.mockResolvedValueOnce(stale).mockResolvedValueOnce(closed);
    await expect(addPasskey("Phone")).rejects.toMatchObject({ message: expect.stringContaining("Press the button again") });
    fake.passkey.addPasskey.mockResolvedValueOnce(closed);
    await expect(addPasskey("Phone")).rejects.toMatchObject({ message: expect.stringContaining("No passkey was made") });
  });

  it("ask for the password instead when one is set, and change nothing when that is closed", async () => {
    const ask = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const stop = onConfirmNeeded(ask);
    fake.$fetch.mockResolvedValueOnce(stale).mockResolvedValueOnce(ok({ set: true })).mockResolvedValueOnce(ok());
    await deletePasskey("1");
    fake.$fetch.mockResolvedValueOnce(stale).mockResolvedValueOnce(ok({ set: true }));
    await expect(deletePasskey("1")).rejects.toMatchObject({ code: "forbidden" });
    expect(fake.signIn.passkey).not.toHaveBeenCalled();
    fake.$fetch.mockResolvedValueOnce(stale).mockResolvedValueOnce(ok({ set: false })).mockResolvedValueOnce(ok());
    await deletePasskey("1");
    expect(fake.signIn.passkey).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledTimes(2);
    stop();
  });

  it("pass on other refusals unchanged", async () => {
    fake.$fetch.mockResolvedValue({ data: null, error: { status: 409, code: "LONGHAND", message: "This is your only passkey." } });
    await expect(deletePasskey("1")).rejects.toMatchObject({ code: "conflict", message: "This is your only passkey." });
    expect(fake.signIn.passkey).not.toHaveBeenCalled();
  });
});

it("signs out other devices", async () => {
  fake.$fetch.mockResolvedValue(ok());
  await signOutOtherDevices();
  expect(fake.$fetch).toHaveBeenCalledWith("/revoke-other-sessions", expect.objectContaining({ method: "POST" }));
});
