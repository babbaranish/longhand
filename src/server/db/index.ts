import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "../env";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const globalForDb = globalThis as unknown as { longhandDb?: Db };

/** Lazy, and kept across dev reloads so connections do not pile up. */
export function db(): Db {
  globalForDb.longhandDb ??= drizzle(
    new Pool({ connectionString: env().DATABASE_URL, max: 10, statement_timeout: 15_000 }),
    { schema },
  );
  return globalForDb.longhandDb;
}

export { schema };
