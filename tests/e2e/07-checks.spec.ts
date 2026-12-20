import type { Preferences } from "@/lib/types";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { prose } from "./prose";
import { expectSaved, manuscript, openBook, openTool } from "./workspace";

const TEXT = "She recieved the letter. He sat on the the wall. The colour of the sky was grey. Marrowby waved.";

test("the checker comes after the text, flags real slips and one undo takes a fix back", async ({ page, api }) => {
  test.setTimeout(90_000);
  const engine: string[] = [];
  page.context().on("request", (request) => {
    if (/\.wasm/.test(request.url()) || request.headers()["sec-fetch-dest"] === "worker") engine.push(request.url());
  });
  page.on("worker", (worker) => engine.push(worker.url()));

  await page.addInitScript(() => {
    const times = ((window as unknown as { times: Record<string, number> }).times = {});
    const note = (name: string) => void ((times as Record<string, number>)[name] ??= performance.now());
    window.Worker = class extends Worker {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        note("engine");
        super(...args);
      }
    };
    new MutationObserver(() => document.querySelector(".manuscript")?.textContent && note("text")).observe(document, { childList: true, subtree: true });
  });

  const { id } = await api.createBook("Checks");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, [TEXT]);
  await openBook(page, id);
  const misspelt = page.locator(".check-spelling", { hasText: "recieved" });
  await expect(misspelt).toBeVisible({ timeout: 30_000 });
  expect(engine.length).toBeGreaterThan(0);
  // The text is there before the checker is asked for.
  const times = await page.evaluate(() => (window as unknown as { times: Record<string, number> }).times);
  expect(times.text).toBeLessThan(times.engine);
  await openTool(page, "Checks");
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
  await expect(misspelt).toBeVisible();
  await page.goto("/settings");
  await page.getByRole("button", { name: "Remove Marrowby" }).click();
  await expect.poll(async () => (await api.call<Preferences>("GET", "/api/preferences")).dictionary).toEqual([]);
});

const SLIP = "hehe this is grammr issue";
const slip = (page: Page) => page.locator(".check-spelling", { hasText: "grammr" });
const card = (page: Page) => page.getByRole("dialog").filter({ has: page.getByRole("group", { name: "Suggestions for grammr" }) });

test("a slip is underlined while writing, and its card fixes it with one undo", async ({ page, api }) => {
  const { id } = await api.createBook("While writing");
  const [chapter] = await api.tree(id);
  await openBook(page, id);
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type(SLIP, { delay: 40 });
  await expect(slip(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Checks", exact: true, level: 2 })).toHaveCount(0);
  await slip(page).click();
  await card(page).getByRole("button", { name: "grammar", exact: true }).click();
  await expect(card(page)).toHaveCount(0);
  await expect(manuscript(page)).toHaveText("hehe this is grammar issue");
  await expect(slip(page)).toHaveCount(0);
  await page.keyboard.press("Meta+z");
  await expect(manuscript(page)).toHaveText(SLIP);
  await expect(slip(page)).toBeVisible();
  await expectSaved(page, api, chapter.id, SLIP);
});

test("a word added to the dictionary from its card stays accepted after a reload", async ({ page, api }) => {
  const { id } = await api.createBook("Dictionary card");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, [`${SLIP} and I recieved it`]);
  await openBook(page, id);
  await slip(page).click({ timeout: 30_000 });
  await card(page).getByRole("button", { name: "Add to dictionary" }).click();
  await expect(slip(page)).toHaveCount(0);
  await expect.poll(async () => (await api.call<Preferences>("GET", "/api/preferences")).dictionary).toEqual(["grammr"]);
  await page.reload();
  await expect(page.locator(".check-spelling", { hasText: "recieved" })).toBeVisible({ timeout: 30_000 });
  await expect(slip(page)).toHaveCount(0);
});

test("the switch in Settings turns underlining off, also after a reload", async ({ page, api }) => {
  const { id } = await api.createBook("Switched off");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, [SLIP]);
  await page.goto("/settings");
  const control = page.getByRole("switch", { name: "Underline while I write" });
  await expect(control).toBeChecked();
  await control.click();
  await expect.poll(async () => (await api.call<Preferences>("GET", "/api/preferences")).underlineChecks).toBe(false);
  await page.reload();
  await expect(control).not.toBeChecked();
  await openBook(page, id);
  await page.waitForTimeout(6_000);
  await expect(page.locator(".check")).toHaveCount(0);
  // The panel still works for someone who wants to look now and then.
  await openTool(page, "Checks");
  await expect(slip(page)).toBeVisible({ timeout: 30_000 });
});

test("the keyboard opens the card, and Escape goes back to the text", async ({ page, api }) => {
  const { id } = await api.createBook("Card by keyboard");
  await openBook(page, id);
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("This is grammr", { delay: 40 });
  await page.keyboard.type(" issue", { delay: 40 });
  await expect(slip(page)).toBeVisible({ timeout: 30_000 });
  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(200);
  await page.keyboard.press("Meta+'");
  await expect(card(page)).toBeVisible();
  await expect(card(page).getByRole("button").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(card(page)).toHaveCount(0);
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("X");
  await expect(manuscript(page)).toHaveText("This is gramXmr issue");
});

test("the keyboard finds an underlined word that is scrolled out of view", async ({ page, api }) => {
  const { id } = await api.createBook("Out of view");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, [SLIP, ...prose(3_000)]);
  await openBook(page, id);
  await expect(slip(page)).toBeVisible({ timeout: 30_000 });
  await slip(page).click();
  await expect(card(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card(page)).toHaveCount(0);
  // The cursor stays on the word while the page is scrolled away with the wheel.
  await page.locator("#page").evaluate((element) => element.scrollTo(0, 4_000));
  await expect(slip(page)).not.toBeInViewport();
  await page.keyboard.press("Meta+'");
  await expect(card(page)).toBeVisible();
  await expect(slip(page)).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("X");
  await expect(manuscript(page).locator("p").first()).toHaveText(/^hehe this is gr?a?m?m?r?X[gramr]* issue$|^hehe this is X?grammrX? issue$/);
});

test("a word with both a comment and an underline answers for both", async ({ page, api }) => {
  const { id } = await api.createBook("Both");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, [SLIP]);
  await openBook(page, id);
  await expect(slip(page)).toBeVisible({ timeout: 30_000 });
  await manuscript(page).focus();
  await page.keyboard.press("Meta+a");
  await page.waitForTimeout(200);
  await page.keyboard.press("Meta+Alt+a");
  await page.getByLabel("New comment").fill("Say it better");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(manuscript(page).locator(".comment").first()).toBeVisible();
  await expect(slip(page)).toBeVisible();
  await slip(page).click();
  await expect(card(page)).toBeVisible();
  await expect(page.getByRole("list", { name: "Comments", exact: true }).locator("[aria-current]")).toContainText("Say it better");
  await card(page).getByRole("button", { name: "grammar", exact: true }).click();
  await expect(manuscript(page)).toHaveText("hehe this is grammar issue");
  await expect(page.getByRole("list", { name: "Comments", exact: true }).getByText("Say it better")).toBeVisible();
});

test.describe("on a narrow touch screen", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("nothing is underlined until the panel opens", async ({ page, api }) => {
    const { id } = await api.createBook("Phone checks");
    const [chapter] = await api.tree(id);
    await api.write(chapter.id, [SLIP]);
    await openBook(page, id);
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    await page.waitForTimeout(6_000);
    await expect(page.locator(".check")).toHaveCount(0);
    await openTool(page, "Checks");
    await expect(slip(page)).toBeVisible({ timeout: 30_000 });
  });
});
