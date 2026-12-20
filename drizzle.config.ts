import { defineConfig } from "drizzle-kit";

// No credentials on purpose: drizzle-kit only writes migration files here. scripts/migrate.ts applies them.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema.ts",
  out: "./drizzle",
});
