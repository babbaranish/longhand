import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { env } from "../env";

const TAG = 16;
const IV = 12;
const key = () => Buffer.from(hkdfSync("sha256", env().AUTH_SECRET, "", "longhand drive secret v1", 32));

export const newSecret = () => randomBytes(32).toString("base64url");

/** The user id is bound in, so one account's stored secret is no use in another's row. */
export function lockSecret(secret: string, userId: string): string {
  const iv = randomBytes(IV);
  const cipher = createCipheriv("aes-256-gcm", key(), iv, { authTagLength: TAG }).setAAD(Buffer.from(userId));
  return Buffer.concat([iv, cipher.update(secret, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64");
}

/** Null when it was locked with another AUTH_SECRET, as after a move to a new computer, or is damaged. */
export function unlockSecret(locked: string, userId: string): string | null {
  const bytes = Buffer.from(locked, "base64");
  if (bytes.length <= IV + TAG) return null;
  const decipher = createDecipheriv("aes-256-gcm", key(), bytes.subarray(0, IV), { authTagLength: TAG })
    .setAAD(Buffer.from(userId))
    .setAuthTag(bytes.subarray(-TAG));
  try {
    return Buffer.concat([decipher.update(bytes.subarray(IV, -TAG)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
