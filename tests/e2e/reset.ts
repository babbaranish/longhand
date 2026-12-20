import { Client } from "pg";
import { DATABASE_PORT, DATABASE_URL } from "./env";

/**
 * Empties the throwaway test database. Runs only when E2E_RESET=1, because every other test cleans up
 * through the app itself.
 */
export async function resetDatabase(address = DATABASE_URL) {
  const { hostname, port, pathname } = new URL(address);
  if (hostname !== "127.0.0.1" || port !== String(DATABASE_PORT) || pathname !== "/longhand_test") {
    throw new Error(`Only the throwaway container (127.0.0.1:${DATABASE_PORT}/longhand_test) may be reset.`);
  }
  const client = new Client({ host: hostname, port: DATABASE_PORT, database: "longhand_test", user: "longhand_app", password: "test" });
  await client.connect();
  try {
    const { rows } = await client.query<{ name: string }>("select current_database() as name");
    if (rows[0].name !== "longhand_test") throw new Error("This is not the test database.");
    // Every other table hangs off the account and goes with it.
    await client.query('delete from "user"');
    await client.query("delete from verification");
    await client.query("delete from rate_limit");
  } finally {
    await client.end();
  }
}
