import { DEFAULT_PREFERENCES, type Preferences } from "@/lib/types";
import { expect, test } from "./fixtures";
import { prose } from "./prose";
import { blocks, expectSaved, manuscript, openBook, row, toEnd } from "./workspace";

test("typed text is saved and the same after a reload", async ({ page, api }) => {
  const { id } = await api.createBook("Typing");
  const [chapter] = await api.tree(id);
  await openBook(page, id);
  // A new book opens with the cursor already in the text.
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type('She said, "Come in." It wasn\'t locked--not ever...');
  await page.keyboard.press("Enter");
  await page.keyboard.type("Naïve café, 東京, 🌧️.");
  const typed = ["She said, “Come in.” It wasn’t locked–not ever…", "Naïve café, 東京, 🌧️."];
  expect(await blocks(page)).toEqual(typed);
  await expectSaved(page, api, chapter.id, typed.join("\n"));

  await page.reload();
  await expect(manuscript(page)).toContainText("東京");
  expect(await blocks(page)).toEqual(typed);
});

test("the toolbar works as soon as a chapter with text is open, before any click", async ({ page, api }) => {
  const { id } = await api.createBook("Toolbar ready");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, ["Some text."]);
  await openBook(page, id);
  const bar = page.getByRole("toolbar", { name: "Formatting" });
  for (const name of ["Bold", "Scene break", "Add image"]) await expect(bar.getByRole("button", { name })).toBeEnabled();
});

test("an empty chapter is one empty paragraph, and a heading can be chosen before typing", async ({ page, api }) => {
  const { id } = await api.createBook("Empty");
  await openBook(page, id);
  await expect.soft(manuscript(page).locator("hr")).toHaveCount(0);
  await expect.soft(manuscript(page).locator(":scope > p")).toHaveCount(1);
  await page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: /text style$/ }).click();
  await page.getByRole("menuitem", { name: "Heading", exact: true }).click();
  // The cursor goes back to the text a few milliseconds after the menu closes.
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("A Heading");
  await expect(manuscript(page).locator("h1")).toHaveText("A Heading");
});

test("a new book that opens with speech gets curly quotes", async ({ page, api }) => {
  const { id } = await api.createBook("Speech first");
  await openBook(page, id);
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type('"Come in," she said.');
  expect(await blocks(page)).toEqual(["“Come in,” she said."]);
});

test("bold, italic, undo and redo from the keyboard", async ({ page, api }) => {
  const { id } = await api.createBook("Keys");
  const [chapter] = await api.tree(id);
  await openBook(page, id);
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("plain ");
  await page.keyboard.press("Meta+b");
  await page.keyboard.type("strong");
  await page.keyboard.press("Meta+b");
  await page.keyboard.press("Meta+i");
  await page.keyboard.type(" soft");
  await page.keyboard.press("Meta+i");
  await expect(manuscript(page).locator("strong")).toHaveText("strong");
  await expect(manuscript(page).locator("em")).toHaveText(" soft");

  // A pause makes the next words an undo step of their own.
  await page.waitForTimeout(700);
  await page.keyboard.type(" regret");
  await expect(manuscript(page)).toContainText("regret");
  await page.keyboard.press("Meta+z");
  expect(await blocks(page)).toEqual(["plain strong soft"]);
  await page.keyboard.press("Meta+Shift+z");
  expect(await blocks(page)).toEqual(["plain strong soft regret"]);
  await expectSaved(page, api, chapter.id, "plain strong soft regret");
  await page.reload();
  await expect(manuscript(page).locator("strong")).toHaveText("strong");
  await expect(manuscript(page).locator("em")).toHaveText(/^ soft/);
});

test("headings, lists, quote, scene break, link, undo and redo from the toolbar", async ({ page, api }) => {
  const { id } = await api.createBook("Toolbar");
  const [chapter] = await api.tree(id);
  const bar = page.getByRole("toolbar", { name: "Formatting" });
  const text = manuscript(page);
  await openBook(page, id);

  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("Opening");
  await page.keyboard.press("Enter");
  await bar.getByRole("button", { name: /text style$/ }).click();
  await page.getByRole("menuitem", { name: "Heading", exact: true }).click();
  await expect(text).toBeFocused();
  await page.keyboard.type("A Heading");
  await page.keyboard.press("Enter");
  await bar.getByRole("button", { name: "Bulleted list" }).click();
  await page.keyboard.type("salt");
  await page.keyboard.press("Enter");
  await page.keyboard.type("rope");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await bar.getByRole("button", { name: "Numbered list" }).click();
  await page.keyboard.type("first");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await bar.getByRole("button", { name: "Quote" }).click();
  await page.keyboard.type("Quoted words");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Before");
  await bar.getByRole("button", { name: "Scene break" }).click();
  await page.keyboard.type("After ");
  await page.keyboard.press("Meta+Enter");
  await page.keyboard.type("See ");
  await bar.getByRole("button", { name: "Link" }).click();
  await page.getByLabel("Link address").fill("javascript:alert(1)");
  await page.getByRole("button", { name: "Add link" }).click();
  await expect(page.getByText("That is not an address Longhand can use.")).toBeVisible();
  await page.getByLabel("Link address").fill("example.com");
  await page.getByRole("button", { name: "Add link" }).click();

  const check = async () => {
    await expect(text.locator("h1")).toHaveText("A Heading");
    await expect(text.locator("ul > li")).toHaveText(["salt", "rope"]);
    await expect(text.locator("ol > li")).toHaveText(["first"]);
    await expect(text.locator("blockquote")).toHaveText("Quoted words");
    await expect(text.locator("hr.scene-break")).toHaveCount(2);
    await expect(text.getByRole("link", { name: "example.com" })).toHaveAttribute("href", "https://example.com");
  };
  await check();
  await page.waitForTimeout(700);
  await page.keyboard.type(" last");
  await bar.getByRole("button", { name: "Undo" }).click();
  await expect(text).not.toContainText("last");
  await bar.getByRole("button", { name: "Redo" }).click();
  await expect(text).toContainText("last");
  await expect.poll(() => api.text(chapter.id)).toContain("last");
  await page.reload();
  await check();
});

test("the chapter title and the word counts follow the writing", async ({ page, api }) => {
  const { id } = await api.createBook("Counts");
  const [first] = await api.tree(id);
  const second = await api.addNode(id, { title: "Other" });
  await api.write(second.id, ["one two three"]);
  await openBook(page, id, first.id);
  await page.getByRole("textbox", { name: "Title" }).fill("The Storm");
  await page.keyboard.press("Enter");
  await expect(manuscript(page)).toBeFocused();
  await expect(row(page, /^Chapter 1, The Storm, /)).toBeVisible();
  await page.keyboard.type("It began with rain");
  await expect(page.getByRole("banner").getByText(/^4 words.*, 7 in the book$/)).toBeVisible();
  await expect(row(page, "Chapter 1, The Storm, 4 words")).toBeVisible();
  await expect.poll(async () => (await api.tree(id))[0]).toMatchObject({ title: "The Storm", wordCount: 4 });
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("The Storm");
  await expect(page.getByRole("banner").getByText(/^4 words.*, 7 in the book$/)).toBeVisible();
});

test("focus mode hides everything but the page, and Escape leaves it", async ({ page, api }) => {
  const { id } = await api.createBook("Focus");
  await openBook(page, id);
  await page.keyboard.press("Meta+Shift+f");
  await expect(page.getByRole("button", { name: "Leave focus mode" })).toBeVisible();
  await expect(page.getByRole("tree", { name: "Chapters" })).toBeHidden();
  await page.keyboard.type("Still typing");
  await expect(manuscript(page)).toHaveText("Still typing");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tree", { name: "Chapters" })).toBeVisible();
});

test("the editor uses the chosen font, toolbar and shortcuts", async ({ page, api }) => {
  const { id } = await api.createBook("Preferences");
  await api.call<Preferences>("PATCH", "/api/preferences", {
    editorFont: "typewriter", fontSize: 22, toolbar: ["bold", "undo"],
    shortcuts: { ...DEFAULT_PREFERENCES.shortcuts, newChapter: "Mod-Shift-j", sceneBreak: "F9" },
  });
  await openBook(page, id);
  const style = await manuscript(page).evaluate((element) => {
    const { fontFamily, fontSize } = getComputedStyle(element);
    return { fontFamily, fontSize };
  });
  expect(style.fontFamily).toContain("monospace");
  expect(style.fontSize).toBe("22px");
  await expect(page.getByRole("toolbar", { name: "Formatting" }).getByRole("button")).toHaveText(["", ""]);
  await expect(page.getByRole("toolbar").getByRole("button", { name: "Italic" })).toHaveCount(0);
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("Scene");
  await page.keyboard.press("F9");
  await expect(manuscript(page).locator("hr.scene-break")).toHaveCount(1);
  await toEnd(page);
  await page.keyboard.press("Meta+Enter");
  await expect(manuscript(page).locator("hr.scene-break")).toHaveCount(1);
  await page.keyboard.press("Meta+Shift+j");
  await expect(row(page, /^Chapter 2, /)).toBeVisible();
});

test("dragging a selection to the bottom edge scrolls on", async ({ page, api }) => {
  const { id } = await api.createBook("Long selection");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, prose(4_000));
  await openBook(page, id);
  const box = (await manuscript(page).locator("p").first().boundingBox())!;
  const top = () => page.locator("#page").evaluate((element) => element.scrollTop);
  const before = await top();
  await page.mouse.move(box.x + 100, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, 600, { steps: 10 });
  // A hand resting on the edge still moves a little.
  for (let i = 0; i < 20; i++) {
    await page.mouse.move(box.x + 100 + (i % 2) * 12, 897);
    await page.waitForTimeout(50);
  }
  await page.mouse.up();
  expect((await top()) - before).toBeGreaterThan(200);
  expect((await page.evaluate(() => getSelection()!.toString())).length).toBeGreaterThan(2_000);
});

test("the line being written stays well above the bottom of the window", async ({ page, api }) => {
  const { id } = await api.createBook("Comfortable line");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, prose(2_000));
  await openBook(page, id);
  await toEnd(page);
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Enter");
    await page.keyboard.type("Another line at the end.", { delay: 10 });
    const bottom = await manuscript(page).locator("p").last().evaluate((element) => element.getBoundingClientRect().bottom);
    expect(bottom).toBeLessThan(900 * 0.75);
    expect(bottom).toBeGreaterThan(96);
  }
  // Also when a click low on the page came first, which by itself must not move it.
  await page.locator("#page").evaluate((element) => element.scrollTo(0, 600));
  const x = (await manuscript(page).boundingBox())!.x + 200;
  await page.mouse.click(x, 870);
  await page.keyboard.type("word", { delay: 30 });
  const caret = await page.evaluate(() => getSelection()!.getRangeAt(0).getBoundingClientRect().bottom);
  expect(caret).toBeLessThan(900 * 0.75);
});
