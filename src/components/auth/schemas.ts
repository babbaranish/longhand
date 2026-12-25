import * as z from "zod";
import { MAX_PASSWORD, MIN_PASSWORD } from "@/lib/password";

// Zod otherwise tries eval, which the page's security policy reports. See validation.ts.
z.config({ jitless: true });

// Only what the form can tell before it is sent. The server checks the codes themselves.
const needed = (max: number, message: string) => z.string().trim().min(1, message).max(max);

const setup = { name: needed(80, "needs a name"), code: needed(220, "Paste the setup code here.") };
// Never trimmed: a space can be part of a password.
const newPassword = z.string().min(MIN_PASSWORD, `Use at least ${MIN_PASSWORD} characters.`).max(MAX_PASSWORD);

export const setupForm = z.object({ ...setup, password: newPassword });
export const passkeySetupForm = z.object({ ...setup, password: z.string() });
export const newPasswordForm = z.object({ password: newPassword });
export const passwordForm = z.object({ password: z.string().min(1, "Enter your password.").max(MAX_PASSWORD) });
export const recoverForm = z.object({ code: needed(40, "Enter one of your recovery codes.") });
export const passkeyForm = z.object({ name: needed(100, "Give the passkey a name, for example MacBook.") });
