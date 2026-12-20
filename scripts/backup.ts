// Makes one encrypted backup of the database and the images.
// Usage: npx tsx scripts/backup.ts [--to <folder>]   or   npx tsx scripts/backup.ts --show-key
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import { verifyBackup } from "./lib/archive";
import { encryptStream, frame } from "./lib/crypt";
import { createKey, formatKey, readKey } from "./lib/keychain";
import { LOCAL_ARGS, PG_BIN, appSettings, main, output } from "./lib/local";

const KEEP = 30;
const BACKUP_NAME = /^longhand-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.lhbackup$/;

main(async () => {
  const { values } = parseArgs({ options: { to: { type: "string" }, "show-key": { type: "boolean", default: false } } });

  if (values["show-key"]) {
    const key = readKey();
    if (!key) throw new Error("There is no backup key yet. It is created with the first backup.");
    console.log("Recovery key. Write it on paper and keep it away from this Mac:\n");
    console.log(`  ${formatKey(key)}\n`);
    console.log("Anyone with this key and a backup file can read your manuscripts.");
    console.log("Without it, the backups cannot be opened if this Mac is lost.");
    return;
  }

  const { database, dataDir } = appSettings();
  if (!(await stat(dataDir).catch(() => null))?.isDirectory()) {
    throw new Error(`The images folder is missing: ${dataDir}. No backup was made.`);
  }
  let key = readKey();
  // A key made by the daily backup would go unseen, and nobody would write it down.
  if (!key && !process.stdin.isTTY) {
    throw new Error(
      "There is no backup key in the keychain, so no backup was made. Run npx tsx scripts/backup.ts yourself in Terminal once, and write down the key.",
    );
  }
  const folder = resolve(values.to ?? join(homedir(), "Documents/Longhand Backups"));
  await mkdir(folder, { recursive: true, mode: 0o700 });

  if (!key) {
    key = createKey();
    console.log("Created a backup key in your keychain. Now run this and write the key down:");
    console.log("  npx tsx scripts/backup.ts --show-key\n");
  }

  const name = `longhand-${new Date().toISOString().slice(0, 19).replaceAll(":", "-")}Z.lhbackup`;
  const partial = join(folder, `${name}.partial`);
  const written = createHash("sha256");

  async function* content() {
    // Database first: an image added in between is then an extra file, never a missing one.
    const parts = [
      output(join(PG_BIN, "pg_dump"), [...LOCAL_ARGS, "--format=custom", database]),
      // transfers/ holds half-finished uploads and downloads, not writing.
      output("/usr/bin/tar", ["--no-mac-metadata", "--exclude", "./transfers", "-cf", "-", "-C", dataDir, "."]),
    ];
    for (const part of parts) {
      for await (const chunk of frame(part)) {
        written.update(chunk);
        yield chunk;
      }
    }
  }

  // wx: a file that another run is writing is never touched, not even to clean up.
  const file = createWriteStream(partial, { flags: "wx", mode: 0o600, flush: true });
  let opened = false;
  file.once("open", () => (opened = true));
  try {
    await pipeline(content, encryptStream(key), file);
    if ((await verifyBackup(partial, key)) !== written.digest("hex")) {
      throw new Error("The backup did not read back correctly, so it was not kept.");
    }
    await rename(partial, join(folder, name));
  } catch (error) {
    if (opened) await rm(partial, { force: true });
    throw error;
  }
  console.log(`Backup made and checked: ${join(folder, name)}`);

  // Names start with the date, so sorting by name sorts by age.
  const backups = (await readdir(folder)).filter((entry) => BACKUP_NAME.test(entry)).sort();
  for (const old of backups.slice(0, -KEEP)) {
    await rm(join(folder, old));
    console.log(`Removed old backup: ${old}`);
  }
});
