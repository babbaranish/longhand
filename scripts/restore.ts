// Puts a backup into a new database and a new images folder. It never replaces anything.
// Usage: npx tsx scripts/restore.ts --file <backup> --database longhand_restored --assets <new folder> [--enter-key]
import { createReadStream } from "node:fs";
import { lstat, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import { Client } from "pg";
import { verifyBackup } from "./lib/archive";
import { decryptStream, sectionReader } from "./lib/crypt";
import { askForKey, readKey } from "./lib/keychain";
import { LOCAL, LOCAL_ARGS, PG_BIN, ROOT, isLonghandDatabase, main, run } from "./lib/local";

async function checkServer(database: string) {
  const client = new Client({ ...LOCAL, database: "postgres" });
  await client.connect();
  try {
    const { rows } = await client.query(
      `SELECT EXISTS (SELECT FROM pg_database WHERE datname = $1) AS taken,
              EXISTS (SELECT FROM pg_roles WHERE rolname = 'longhand_app') AS ready`,
      [database],
    );
    if (rows[0].taken) throw new Error(`The database ${database} already exists. Choose another name.`);
    if (!rows[0].ready) throw new Error("The login longhand_app does not exist yet. Run scripts/setup-db.sh first.");
  } finally {
    await client.end();
  }
}

main(async () => {
  const { values } = parseArgs({
    options: {
      file: { type: "string" },
      database: { type: "string" },
      assets: { type: "string" },
      "enter-key": { type: "boolean", default: false },
    },
  });
  const { file, database } = values;
  if (!file || !database || !values.assets) {
    throw new Error("Usage: npx tsx scripts/restore.ts --file <backup> --database longhand_restored --assets <new folder>");
  }
  if (!isLonghandDatabase(database)) {
    throw new Error("The new database name must start with longhand_ and use only small letters, digits and _.");
  }
  const assets = resolve(values.assets);
  if (await lstat(assets).catch(() => null)) throw new Error(`${assets} already exists. Choose a new folder.`);
  await checkServer(database);

  const key = values["enter-key"] ? await askForKey() : readKey();
  if (!key) throw new Error("There is no backup key in this Mac's keychain. Add --enter-key to type your recovery key.");

  console.log("Checking the whole backup first...");
  await verifyBackup(file, key);
  console.log("The backup is complete and undamaged.");

  const made: string[] = [];
  try {
    // Both of these fail if the name was taken in the meantime. Database first: if that fails, nothing is left behind.
    await run(join(PG_BIN, "createdb"), [...LOCAL_ARGS, "--template=template0", "--encoding=UTF8", database]);
    made.push(`the database ${database}`);
    await mkdir(assets, { mode: 0o700 });
    made.push(`the folder ${assets}`);
    await pipeline(createReadStream(file), decryptStream(key), async (plain: AsyncIterable<Buffer>) => {
      const reader = sectionReader(plain);
      await run(
        join(PG_BIN, "pg_restore"),
        [...LOCAL_ARGS, "--no-owner", "--no-acl", "--single-transaction", "-d", database],
        reader.section(),
      );
      await run("/usr/bin/tar", ["-xf", "-", "-C", assets], reader.section());
      await reader.end();
    });
    // Until the access rules are set, only the Mac user can read these tables.
    // Old sign-ins go first: a backup would bring back sessions that were ended since.
    const psql = [...LOCAL_ARGS, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", database];
    await run(join(PG_BIN, "psql"), [...psql, "-c", "TRUNCATE public.session, public.verification, public.rate_limit"]);
    await run(join(PG_BIN, "psql"), [...psql, "-f", join(ROOT, "scripts/lib/grants.sql")]);
  } catch (error) {
    console.error(
      made.length === 0
        ? "\nNothing was restored, and nothing was left behind."
        : `\nThe restore stopped halfway. Do not use ${made.join(" or ")}. Your current data was not touched.`,
    );
    throw error;
  }

  console.log(`Restored into the database ${database} and the folder ${assets}.`);
  console.log("Longhand still uses your current data. docs/RUN-LOCALLY.md explains how to switch over.");
  console.log("\nAfter switching, sign in again and open Settings:");
  console.log("  - Check your password and passkeys. The backup brings back the ones you had when it was made.");
  console.log("  - Make new recovery codes. The backup brings back the old ones, including codes you have used since.");
});
