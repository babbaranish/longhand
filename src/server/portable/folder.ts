import "server-only";
import { createHash } from "node:crypto";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { env } from "@/server/env";

const KEEP_FOR = 24 * 60 * 60 * 1000;

/** Where one writer's files wait on their way in or out. Whatever is older than a day is cleared away. */
export async function transferFolder(userId: string): Promise<string> {
  // Hashed, so that a user id can never name another folder.
  const folder = resolve(env().DATA_DIR, "transfers", createHash("sha256").update(userId).digest("hex"));
  await mkdir(folder, { recursive: true, mode: 0o700 });
  for (const name of await readdir(folder)) {
    const path = resolve(folder, name);
    const info = await stat(path).catch(() => null);
    if (info && Date.now() - info.mtimeMs > KEEP_FOR) await rm(path, { force: true });
  }
  return folder;
}
