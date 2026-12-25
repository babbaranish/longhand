"use client";

import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "better-auth/client";
import { ApiError } from "./api";

const client = createAuthClient({ plugins: [passkeyClient()] });

export interface PasskeyInfo {
  id: string;
  name: string | null;
  createdAt: string | null;
}

type Result<T> = { data: T | null; error: { status?: number; code?: string; message?: string } | null };

const MESSAGES: Record<string, string> = {
  ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED: "This device already has a passkey for Longhand.",
  PASSKEY_NOT_FOUND: "Longhand does not know that passkey. Choose another one, or use a recovery code.",
  UNKNOWN_ERROR: "This browser could not open a passkey prompt. Open Longhand at its usual address in an up to date browser.",
};

const SIGN_IN_CLOSED = "The passkey prompt was closed or timed out. Try again when you are ready.";
const NOT_MADE = "No passkey was made. The prompt was closed or timed out. Try again.";

/** The server did not take the setup code, recovery code or password that was typed. */
export class CodeError extends ApiError {}

/** Turns Better Auth's result into data, or an error whose message can be shown as it is. */
async function run<T>(request: Promise<Result<T>>, closed = NOT_MADE): Promise<T> {
  const { data, error } = await request.catch(() => {
    throw new ApiError("offline", "Longhand can't reach the server. Check that it is running, then try again.");
  });
  if (!error) return data as T;
  const { status, code = "", message } = error;
  if (status === 429) throw new ApiError("rate_limited", "Too many tries. Wait five minutes, then try again.");
  if (code === "LONGHAND" && message && status === 401) throw new CodeError("invalid", message);
  if (code === "LONGHAND" && message) throw new ApiError(status === 409 ? "conflict" : "invalid", message);
  if (code === "SESSION_NOT_FRESH") throw new ApiError("forbidden", "Confirm it's you, then try again.");
  if (MESSAGES[code]) throw new ApiError("invalid", MESSAGES[code]);
  if (code === "AUTH_CANCELLED" || code.startsWith("ERROR_")) throw new ApiError("invalid", closed);
  if (status === 401) throw new ApiError("unauthorized", "You are signed out. Sign in and try again.");
  throw new ApiError("server", "Something went wrong on the server. Try again.");
}

const post = <T>(path: string, body: object = {}) => run<T>(client.$fetch<T>(path, { method: "POST", body }));

/** Creates the account, its first passkey and a session. */
export async function setUp(name: string, code: string): Promise<void> {
  const { token } = await post<{ token: string }>("/setup/start", { name, code });
  await run(client.passkey.addPasskey({ name, context: token, createSession: true }));
}

/** Creates the account, its password and a session. */
export async function setUpWithPassword(name: string, code: string, password: string): Promise<void> {
  await post("/setup/password", { name, code, password });
}

export async function signInWithPassword(password: string): Promise<void> {
  await post("/password/sign-in", { password });
}

export async function hasPassword(): Promise<boolean> {
  return (await run(client.$fetch<{ set: boolean }>("/password/status"))).set;
}

/** Sets or replaces the password, and signs out every other device. */
export async function setPassword(password: string): Promise<void> {
  await confirmed(() => post("/password/set", { password }));
}

export async function signIn(): Promise<void> {
  await run(client.signIn.passkey(), SIGN_IN_CLOSED);
}

let askWriter: (() => Promise<boolean>) | null = null;

/** For writers with a password: `ask` shows a dialog that signs in again, and answers false when it is closed. */
export function onConfirmNeeded(ask: () => Promise<boolean>): () => void {
  askWriter = ask;
  return () => {
    askWriter = null;
  };
}

const notConfirmed = () =>
  new ApiError(
    "forbidden",
    "Nothing was changed, because you did not confirm it's you. Try again with your password or a passkey you already have. If you have neither, sign out and use a recovery code.",
  );

/**
 * Some changes need a sign-in from the last ten minutes. When the server says the session is older, this asks for
 * the password or passkey once and tries again. A session that is not confirmed stays as it was.
 */
async function confirmed<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt();
  } catch (e) {
    if (!(e instanceof ApiError && e.code === "forbidden")) throw e;
  }
  if (askWriter && (await hasPassword())) {
    if (!(await askWriter())) throw notConfirmed();
    return attempt();
  }
  try {
    await signIn();
  } catch (e) {
    if (!(e instanceof ApiError && e.code === "invalid")) throw e;
    throw notConfirmed();
  }
  return attempt();
}

export async function signInWithRecoveryCode(code: string): Promise<void> {
  await post("/recovery/sign-in", { code });
}

/** Ends the session. The caller decides where to go next. */
export async function signOut(): Promise<void> {
  await post("/sign-out");
}

export async function addPasskey(name: string): Promise<void> {
  let tries = 0;
  try {
    await confirmed(() => {
      tries++;
      return run(client.passkey.addPasskey({ name }));
    });
  } catch (e) {
    // Some browsers open one prompt per press, so the new passkey may need another one after confirming.
    if (tries === 2 && (e as Error).message === NOT_MADE)
      throw new ApiError("invalid", "You are confirmed. Press the button again to make the new passkey.");
    throw e;
  }
}

export async function listPasskeys(): Promise<PasskeyInfo[]> {
  const keys = await run(client.$fetch<PasskeyInfo[]>("/passkey/list-user-passkeys"));
  return keys.map(({ id, name, createdAt }) => ({
    id,
    name,
    createdAt: createdAt && new Date(createdAt).toISOString(),
  }));
}

/** Also signs out every other device. The server refuses to delete the only way to sign in. */
export async function deletePasskey(id: string): Promise<void> {
  await confirmed(() => post("/passkey/remove", { id }));
}

/** Replaces all earlier codes. Show the result once; it cannot be read again. */
export async function regenerateRecoveryCodes(): Promise<string[]> {
  return (await confirmed(() => post<{ codes: string[] }>("/recovery/regenerate"))).codes;
}

/** Ends every session but this one. */
export async function signOutOtherDevices(): Promise<void> {
  await post("/revoke-other-sessions");
}
