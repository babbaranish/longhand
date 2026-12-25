import { Client } from "pg";
import { DATABASE_PORT, DATABASE_URL } from "./env";

/** Runs statements on the throwaway test database, and refuses any other. */
async function onTestDatabase(statements: string[], address: string) {
  const { hostname, port, pathname } = new URL(address);
  if (hostname !== "127.0.0.1" || port !== String(DATABASE_PORT) || pathname !== "/longhand_test") {
    throw new Error(`Only the throwaway container (127.0.0.1:${DATABASE_PORT}/longhand_test) may be reset.`);
  }
  const client = new Client({ host: hostname, port: DATABASE_PORT, database: "longhand_test", user: "longhand_app", password: "test" });
  await client.connect();
  try {
    const { rows } = await client.query<{ name: string }>("select current_database() as name");
    if (rows[0].name !== "longhand_test") throw new Error("This is not the test database.");
    for (const statement of statements) await client.query(statement);
  } finally {
    await client.end();
  }
}

/**
 * Empties the throwaway test database. Runs only when E2E_RESET=1, because every other test cleans up
 * through the app itself.
 */
export const resetDatabase = (address = DATABASE_URL) =>
  // Every other table hangs off the account and goes with it.
  onTestDatabase(['delete from "user"', "delete from verification", "delete from rate_limit"], address);

/** The app only replaces a password, and the other tests expect an account that has none. */
export const removePassword = () => onTestDatabase(["delete from account", "delete from rate_limit"], DATABASE_URL);

export const ageSessions = () => onTestDatabase(["update session set created_at = now() - interval '11 minutes'"], DATABASE_URL);
