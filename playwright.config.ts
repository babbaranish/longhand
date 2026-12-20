import { defineConfig } from "@playwright/test";
import { ORIGIN, PORT, RESULTS_DIR, serverEnv } from "./tests/e2e/env";

export default defineConfig({
  testDir: "tests/e2e",
  // Playwright empties this folder on every run, and the screenshots next to it must stay.
  outputDir: `${RESULTS_DIR}/runs`,
  // One database and one account, so one test at a time, in file order.
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["json", { outputFile: `${RESULTS_DIR}/report.json` }]],
  use: {
    baseURL: ORIGIN,
    channel: "chrome",
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Nothing but this machine resolves, whether the page asks or Chrome itself does.
    launchOptions: { args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE *.localhost, EXCLUDE 127.0.0.1"] },
  },
  webServer: {
    // E2E_KEEP_BUILD=1 tests the build that is already there.
    command: `${process.env.E2E_KEEP_BUILD ? "" : "npx next build && "}npx next start -H 127.0.0.1 -p ${PORT}`,
    url: `${ORIGIN}/sign-in`,
    timeout: 300_000,
    reuseExistingServer: false,
    env: serverEnv,
  },
});
