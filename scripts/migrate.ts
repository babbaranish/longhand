// Brings the longhand database up to date. Usage: npx tsx scripts/migrate.ts [--dry-run]
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { LOCAL, ROOT, confirm, main } from "./lib/local";

const migrationsFolder = resolve(ROOT, "drizzle");

/** Drizzle applies every file newer than the last one it recorded. This lists the same files. */
async function pendingFiles(client: Client) {
  const journal = JSON.parse(readFileSync(resolve(migrationsFolder, "meta/_journal.json"), "utf8")) as {
    entries: { tag: string; when: number }[];
  };
  const table = await client.query("SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS found");
  if (!table.rows[0].found) return journal.entries;
  const last = await client.query("SELECT max(created_at) AS at FROM drizzle.__drizzle_migrations");
  return journal.entries.filter((entry) => entry.when > Number(last.rows[0].at ?? 0));
}

main(async () => {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean", default: false } } });

  const client = new Client({ ...LOCAL, database: "longhand" });
  await client.connect();
  try {
    const pending = await pendingFiles(client);
    if (pending.length === 0) return console.log("The database longhand is already up to date.");
    console.log("Waiting to be applied to the database longhand:");
    for (const { tag } of pending) console.log(`  drizzle/${tag}.sql`);
    if (values["dry-run"]) return console.log("Dry run: nothing was changed.");
    // An older Longhand that is still running would store chapters in a way the new one cannot open.
    const running = await client.query(
      "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND usename = 'longhand_app' LIMIT 1",
    );
    if (running.rowCount) throw new Error("Longhand is still running. Stop it first, then run this again. Nothing was changed.");
    if (!(await confirm("Apply them?"))) return console.log("Nothing was changed.");
    await migrate(drizzle(client), { migrationsFolder });
    console.log("Done. The database longhand is up to date.");
  } finally {
    await client.end();
  }
});
