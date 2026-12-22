import type { Page } from "@playwright/test";
import type { Preferences } from "@/lib/types";
import { expect, test, type Api } from "./fixtures";
import { prose } from "./prose";
import { blocks, manuscript, openBook, textPage, toEnd } from "./workspace";

/** How far down the window the line at the cursor is, as in the writing spec. */
const caretTop = (page: Page) =>
  page.evaluate(() => {
    const range = getSelection()!.getRangeAt(0).cloneRange();
    const { startContainer: text, startOffset: at } = range;
    if (text instanceof Text && at < text.length) range.setEnd(text, at + 1);
    else if (text instanceof Text) range.setStart(text, at - 1);
    return Math.round(range.getBoundingClientRect().top);
  });
const scrolled = (page: Page) => textPage(page).evaluate((element) => Math.round(element.scrollTop));
const saved = (api: Api) => api.call<Preferences>("GET", "/api/preferences");

/** A line is about 32 px high, so this is about one line either way. */
const BAND = 40;

async function longChapter(api: Api, title: string, typewriterScroll: boolean) {
  await api.call("PATCH", "/api/preferences", { typewriterScroll });
  const { id } = await api.createBook(title);
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, prose(2_000));
  return id;
}

/** Puts a line at the end of the chapter, as a writer does: Enter, then the words. */
async function newLine(page: Page, words = "Another line at the end.") {
  await page.keyboard.press("Enter");
  await page.keyboard.type(words, { delay: 10 });
}

for (const [name, viewport] of [
  ["a laptop window", undefined],
  ["a phone at 390 by 844", { width: 390, height: 844 }],
] as const) {
  test.describe(`with the setting on, on ${name}`, () => {
    if (viewport) test.use({ viewport });

    test("pressing Enter again and again keeps the line being written in one band", async ({ page, api }) => {
      const id = await longChapter(api, "Typewriter enter", true);
      await openBook(page, id);
      await toEnd(page);
      await page.keyboard.type("Start.");
      const start = await caretTop(page);
      for (let i = 0; i < 15; i++) {
        await newLine(page);
        await expect.poll(async () => Math.abs((await caretTop(page)) - start)).toBeLessThanOrEqual(BAND);
      }
    });

    test("arrow keys move the cursor and the line stays in the band", async ({ page, api }) => {
      const id = await longChapter(api, "Typewriter arrows", true);
      await openBook(page, id);
      await toEnd(page);
      await page.keyboard.type("Start.");
      await newLine(page);
      const start = await caretTop(page);
      for (let i = 0; i < 8; i++) {
        await page.keyboard.press("ArrowUp");
        await expect.poll(async () => Math.abs((await caretTop(page)) - start)).toBeLessThanOrEqual(BAND);
      }
      for (let i = 0; i < 8; i++) {
        await page.keyboard.press("ArrowDown");
        await expect.poll(async () => Math.abs((await caretTop(page)) - start)).toBeLessThanOrEqual(BAND);
      }
    });
  });
}

test("a click on a line above does not move the page", async ({ page, api }) => {
  const id = await longChapter(api, "Typewriter click", true);
  await openBook(page, id);
  await toEnd(page);
  await page.keyboard.type("Start.");
  const start = await caretTop(page);
  const before = await scrolled(page);
  const x = (await manuscript(page).boundingBox())!.x + 200;
  await page.mouse.click(x, start - 90);
  expect(await caretTop(page)).toBeLessThan(start - 40);
  expect(await scrolled(page)).toBe(before);
});

test("the wheel scrolls the page and the line is not pulled back", async ({ page, api }) => {
  const id = await longChapter(api, "Typewriter wheel", true);
  await openBook(page, id);
  await toEnd(page);
  await page.keyboard.type("Start.");
  const before = await scrolled(page);
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, -400);
  await expect.poll(() => scrolled(page)).toBeLessThan(before - 200);
  const moved = await scrolled(page);
  await page.waitForTimeout(600);
  expect(await scrolled(page)).toBe(moved);
});

test("with the setting off, typing moves down the window as before", async ({ page, api }) => {
  const id = await longChapter(api, "Typewriter off", false);
  await openBook(page, id);
  await manuscript(page).focus();
  await page.keyboard.press("Meta+ArrowUp");
  await page.keyboard.type("Start.");
  const start = await caretTop(page);
  for (let i = 0; i < 15; i++) await newLine(page);
  expect(await caretTop(page)).toBeGreaterThan(start + 300);
});

test("undo still goes back in small steps", async ({ page, api }) => {
  const id = await longChapter(api, "Typewriter undo", true);
  await openBook(page, id);
  await toEnd(page);
  await page.keyboard.type("Start.");
  for (let i = 0; i < 3; i++) {
    await page.waitForTimeout(600);
    await newLine(page);
  }
  await page.waitForTimeout(600);
  const before = await blocks(page);
  await page.keyboard.type(" Extra words.", { delay: 10 });
  expect(await blocks(page)).not.toEqual(before);
  // A step takes back a word or so, never the lines before it.
  const length = async () => (await blocks(page)).join("").length;
  const full = await length();
  await page.keyboard.press("Meta+z");
  expect(await length()).toBeLessThan(full);
  expect(await length()).toBeGreaterThanOrEqual(before.join("").length);
});

test("the switch in Settings turns it on and it is still on after a reload", async ({ page, api }) => {
  await api.startFresh();
  await page.goto("/settings");
  const control = page.getByRole("switch", { name: "Typewriter scrolling" });
  await expect(control).not.toBeChecked();
  await control.click();
  await expect.poll(async () => (await saved(api)).typewriterScroll).toBe(true);
  await page.reload();
  await expect(control).toBeChecked();
  await control.click();
  await expect.poll(async () => (await saved(api)).typewriterScroll).toBe(false);
});
