import type { Preferences } from "@/lib/types";
import { expect, test } from "./fixtures";
import { manuscript, openBook, openTool } from "./workspace";

const TEXT = "She recieved the letter. He sat on the the wall. The colour of the sky was grey. Marrowby waved.";

test("the checker loads only when asked, flags real slips and one undo takes a fix back", async ({ page, api }) => {
  test.setTimeout(90_000);
  const engine: string[] = [];
  page.context().on("request", (request) => {
    if (/\.wasm/.test(request.url()) || request.headers()["sec-fetch-dest"] === "worker") engine.push(request.url());
  });
  page.on("worker", (worker) => engine.push(worker.url()));

  const { id } = await api.createBook("Checks");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, [TEXT]);
  await openBook(page, id);
  await page.waitForTimeout(2_000);
  expect(engine).toEqual([]);
  await expect(page.locator(".check")).toHaveCount(0);

  await openTool(page, "Checks");
  const misspelt = page.locator(".check-spelling", { hasText: "recieved" });
  await expect(misspelt).toBeVisible({ timeout: 30_000 });
  expect(engine.length).toBeGreaterThan(0);
  await expect(page.locator(".check").filter({ hasText: "the the" })).toBeVisible();
  for (const right of ["colour", "grey", "letter"]) {
    expect((await page.locator(".check").allInnerTexts()).filter((text) => text === right)).toEqual([]);
  }

  await page.getByRole("group", { name: "Suggestions for recieved" }).getByRole("button", { name: "received", exact: true }).click();
  await expect(manuscript(page)).toContainText("She received the letter.");
  await manuscript(page).focus();
  await page.keyboard.press("Meta+z");
  await expect(manuscript(page)).toHaveText(TEXT);

  const name = page.locator(".check-spelling", { hasText: "Marrowby" });
  await expect(name).toBeVisible();
  await page.getByRole("listitem").filter({ hasText: "Marrowby" }).getByRole("button", { name: "Add to dictionary" }).click();
  await expect(name).toHaveCount(0);
  await expect.poll(async () => (await api.call<Preferences>("GET", "/api/preferences")).dictionary).toEqual(["Marrowby"]);
  await expect(misspelt).toBeVisible();

  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.locator(".check")).toHaveCount(0);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Remove Marrowby" }).click();
  await expect.poll(async () => (await api.call<Preferences>("GET", "/api/preferences")).dictionary).toEqual([]);
});
