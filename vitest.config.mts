import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: { alias: { "@": at("./src"), "server-only": at("./tests/server-only.ts") } },
  test: {
    setupFiles: ["tests/setup.ts"], include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"], exclude: ["tests/e2e/**"],
    // A few tests read very large texts and zips, which takes a slow or busy computer more than the usual 5 seconds.
    testTimeout: 30_000,
  },
});
