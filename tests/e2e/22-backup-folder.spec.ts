import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import type { Preferences } from "@/lib/types";
import { expect, test, type Api } from "./fixtures";

// The test server keeps its copies in this folder (BACKUP_DIR, see env.ts).
const dir = process.env.E2E_BACKUP_DIR ?? "";
const COPY = /^Longhand \d{4}-\d{2}-\d{2} \d{2}-\d{2}\.longhand$/;
/** Copies saved at or after `since`, so that copies from earlier runs do not count. */
const copiesSince = (since: number) =>
  readdirSync(dir).filter((name) => COPY.test(name) && statSync(join(dir, name)).mtimeMs >= since);
const saved = (api: Api) => api.call<Preferences>("GET", "/api/preferences");
const lastCopy = (page: Page) =>
  page.locator("dt", { hasText: "Last copy" }).locator("xpath=following-sibling::dd[1]");

test.beforeEach(() => {
  expect(dir, "The test server needs BACKUP_DIR set to a folder, see tests/e2e/env.ts").not.toBe("");
});

test("save now makes a real copy and the status says so", async ({ page, api }) => {
  await api.startFresh();
  await page.goto("/settings");
  const started = Date.now();
  await page.getByRole("button", { name: "Save a copy now" }).click();

  await expect(page.getByRole("status").filter({ hasText: "Copy saved." })).toBeVisible();
  await expect(lastCopy(page)).toContainText(/KB|MB/);
  await expect.poll(() => copiesSince(started).length).toBeGreaterThan(0);
  const [name] = copiesSince(started);
  expect(statSync(join(dir, name)).size).toBeGreaterThan(0);
});

test("is off at first, and the choice is kept after a reload", async ({ page, api }) => {
  await api.startFresh();
  await page.goto("/settings");
  const often = page.getByLabel("Save copies automatically");
  await expect(often).toHaveValue("0");
  await often.selectOption("Once a week");
  await expect.poll(async () => (await saved(api)).folderBackupHours).toBe(168);
  await page.reload();
  await expect(often).toHaveValue("168");
  await often.selectOption("Off");
  await expect.poll(async () => (await saved(api)).folderBackupHours).toBe(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });

  test("the backup folder settings fit 360px without sideways scroll", async ({ page, api }) => {
    await api.startFresh();
    await page.goto("/settings");
    await page.getByRole("heading", { name: "Automatic copies on this computer" }).scrollIntoViewIfNeeded();
    await expect(page.getByRole("button", { name: "Save a copy now" })).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
