import * as z from "zod";

// Zod otherwise tries eval, which the page's security policy reports. See validation.ts.
z.config({ jitless: true });

// Only what the form can tell before it is sent. The server checks the codes themselves.
const needed = (max: number, message: string) => z.string().trim().min(1, message).max(max);

export const setupForm = z.object({
  name: needed(80, "needs a name"),
  code: needed(220, "Paste the setup code here."),
});
export const recoverForm = z.object({ code: needed(40, "Enter one of your recovery codes.") });
export const passkeyForm = z.object({ name: needed(100, "Give the passkey a name, for example MacBook.") });
