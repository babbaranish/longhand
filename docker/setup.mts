// The setup step of compose.yml. It runs at every start, before the app, and is safe to repeat.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client, escapeLiteral } from "pg";

const SECRETS = "/secrets/app.env";
const random = (bytes: number) => randomBytes(bytes).toString("hex");

if (!existsSync(SECRETS)) {
  const lines = [
    `DATABASE_URL=postgresql://longhand_app:${random(32)}@db:5432/longhand`,
    `AUTH_SECRET=${random(32)}`,
    `SETUP_CODE=${random(16)}`,
  ];
  // Renamed into place, so that a start that is cut off never leaves half a file.
  writeFileSync(`${SECRETS}.new`, `${lines.join("\n")}\n`, { mode: 0o600 });
  renameSync(`${SECRETS}.new`, SECRETS);
  console.log("Made new secrets.");
}
const password = /^DATABASE_URL=postgresql:\/\/longhand_app:(\w+)@/m.exec(readFileSync(SECRETS, "utf8"))?.[1];
if (!password) throw new Error("The app's password is missing from the secrets volume.");

const owner = new Client({ host: "/var/run/postgresql", user: "owner", database: "longhand" });
await owner.connect();
try {
  // A statement that fails is written to the database's log, and these hold the password.
  await owner.query("SET log_min_error_statement = 'panic'");
  const role = await owner.query("SELECT FROM pg_roles WHERE rolname = 'longhand_app'");
  // The password is set every time, so the login always matches the secrets.
  await owner.query(
    `${role.rowCount ? "ALTER" : "CREATE"} ROLE longhand_app
     LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD ${escapeLiteral(password)}`,
  );
  await migrate(drizzle(owner), { migrationsFolder: "drizzle" });
  await owner.query(readFileSync("docker/grants.sql", "utf8"));
  console.log("The database is ready.");
} finally {
  await owner.end();
}
