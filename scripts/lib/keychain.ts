import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

const SECURITY = "/usr/bin/security";
const ITEM = ["-a", "longhand", "-s", "longhand-backup-key"];
const NOT_FOUND = 44;

function parseKey(text: string) {
  const hex = text.replace(/\s/g, "");
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error("That is not a Longhand recovery key. It has 64 letters and digits.");
  return Buffer.from(hex, "hex");
}

/** The backup key from the login keychain, or null when there is none. */
export function readKey(): Buffer | null {
  const found = spawnSync(SECURITY, ["find-generic-password", ...ITEM, "-w"], { encoding: "utf8" });
  if (found.status === NOT_FOUND) return null;
  // Anything else, such as a locked keychain, must not look like a missing key: that would create a second one.
  if (found.status !== 0) throw new Error("The keychain did not give out the backup key. Unlock it and try again.");
  return parseKey(found.stdout);
}

export function createKey(): Buffer {
  // `security -i` reads its command from standard input, which keeps the key out of the process list.
  // Without -U it never replaces a key that is already there.
  spawnSync(SECURITY, ["-i"], {
    input: `add-generic-password ${ITEM.join(" ")} -w ${randomBytes(32).toString("hex")}\n`,
  });
  // Use what the keychain holds, not what was sent to it.
  const stored = readKey();
  if (!stored) throw new Error("The backup key could not be saved in the keychain. No backup was made.");
  return stored;
}

export const formatKey = (key: Buffer) => (key.toString("hex").match(/.{8}/g) as string[]).join(" ");

/** Asks for a recovery key without showing it on screen. */
export async function askForKey(): Promise<Buffer> {
  process.stdout.write("Recovery key (it will not be shown): ");
  const hidden = new Writable({ write: (_chunk, _encoding, done) => done() });
  const prompt = createInterface({ input: process.stdin, output: hidden, terminal: true });
  const answer = await prompt.question("").finally(() => prompt.close());
  process.stdout.write("\n");
  return parseKey(answer);
}
