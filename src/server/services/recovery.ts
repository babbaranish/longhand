import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/server/db";
import { recoveryCodes, user } from "@/server/db/schema";

// 32 letters and digits without the ones that look alike (i, l, o, u).
const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

/** Ten codes of 16 characters, 80 random bits each. */
export function generateRecoveryCodes(): string[] {
  return Array.from({ length: 10 }, () =>
    Array.from(randomBytes(16), (byte) => ALPHABET[byte & 31]).join("").replace(/(.{4})(?=.)/g, "$1-"),
  );
}

/** Plain SHA-256 is enough because the codes are random, not chosen by a person. */
export function hashRecoveryCode(code: string): string {
  const typed = code.toLowerCase().replace(/[\s-]/g, "").replaceAll("o", "0").replace(/[il]/g, "1");
  return createHash("sha256").update(typed).digest("hex");
}

/** Makes a fresh set. Every earlier code, used or not, stops working. */
export async function regenerateRecoveryCodes(userId: string): Promise<string[]> {
  const codes = generateRecoveryCodes();
  await db().transaction(async (tx) => {
    // Locks the account so two requests at once cannot leave two valid sets.
    await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for("update");
    await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId));
    await tx.insert(recoveryCodes).values(codes.map((code) => ({ userId, codeHash: hashRecoveryCode(code) })));
  });
  return codes;
}

/** Marks a code as used and returns its owner, or null. One statement, so a code works only once. */
export async function redeemRecoveryCode(code: string): Promise<string | null> {
  const [used] = await db()
    .update(recoveryCodes)
    .set({ usedAt: new Date() })
    .where(and(eq(recoveryCodes.codeHash, hashRecoveryCode(code)), isNull(recoveryCodes.usedAt)))
    .returning({ userId: recoveryCodes.userId });
  return used?.userId ?? null;
}
