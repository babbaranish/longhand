import type { Page } from "@playwright/test";
import { Client } from "pg";
import * as Y from "yjs";
import { toBase64 } from "@/lib/base64";
import { DEFAULT_PREFERENCES, YJS_FIELD, type Preferences } from "@/lib/types";
import { localDay } from "@/lib/words";
import { DATABASE_URL } from "./env";
import { expect, test } from "./fixtures";
import { prose } from "./prose";
import { blocks, expectSaved, manuscript, openBook, openTool, row, textPage, toEnd } from "./workspace";

/** How far down the window the letter at the cursor is. The cursor itself has two places where a line wraps. */
const caretTop = (page: Page) =>
  page.evaluate(() => {
    const range = getSelection()!.getRangeAt(0).cloneRange();
    const { startContainer: text, startOffset: at } = range;
    if (text instanceof Text && at < text.length) range.setEnd(text, at + 1);
    else if (text instanceof Text) range.setStart(text, at - 1);
    return Math.round(range.getBoundingClientRect().top);
  });
const scrolled = (page: Page) => textPage(page).evaluate((element) => Math.round(element.scrollTop));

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

test("undo in a new chapter goes back to an empty page that takes words", async ({ page, api }) => {
  const { id } = await api.createBook("Undo to nothing");
  const [first] = await api.tree(id);
  await openBook(page, id);
  await expect(manuscript(page)).toBeFocused();
  for (const words of ["Hello there", "Once more"]) {
    await page.keyboard.type(words);
    await page.keyboard.press("Meta+z");
    expect(await blocks(page)).toEqual([""]);
  }
  await expect(page.getByText(/can't be shown here/)).toHaveCount(0);
  await page.keyboard.type("It goes on");
  await expectSaved(page, api, first.id, "It goes on");
  await page.keyboard.press("Meta+Alt+n");
  await expect(row(page, /^Chapter 2, /)).toHaveAttribute("aria-selected", "true");
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("Second");
  await page.keyboard.press("Meta+z");
  await page.keyboard.type("Another");
  expect(await blocks(page)).toEqual(["Another"]);
});

test("a chapter stored as empty before is one paragraph in two tabs, with the words of both", async ({ page, context, api }) => {
  const { id } = await api.createBook("Old and empty");
  const [chapter] = await api.tree(id);
  const database = new Client({ connectionString: DATABASE_URL });
  await database.connect();
  await database.query("update documents set state = '\\x0000' where id = $1", [chapter.id]);
  await database.end();
  const other = await context.newPage();
  await Promise.all([openBook(page, id), openBook(other, id)]);
  await manuscript(page).click();
  await page.keyboard.type("Hello.");
  await expect(manuscript(other)).toHaveText("Hello.");
  await toEnd(other);
  await other.keyboard.type(" World.");
  await expect(manuscript(page)).toHaveText("Hello. World.");
  for (const tab of [page, other]) expect(await blocks(tab)).toEqual(["Hello. World."]);
  // The sentence, and then the space in front of it.
  for (let i = 0; i < 2; i++) await other.keyboard.press("Meta+z");
  await expect.poll(() => blocks(page)).toEqual(["Hello."]);
  await page.keyboard.press("Meta+z");
  await expect.poll(() => blocks(other)).toEqual([""]);
  await page.keyboard.type("Again.");
  await expectSaved(page, api, chapter.id, "Again.");
  await page.reload();
  await expect(manuscript(page)).toHaveText("Again.");
  expect(await blocks(page)).toEqual(["Again."]);
});

test("one undo takes back a sentence, not everything typed without a pause", async ({ page, api }) => {
  const { id } = await api.createBook("Undo steps");
  await openBook(page, id);
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("The ferry came in. Nobody was on it.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("She waited");
  const undone = [["The ferry came in. Nobody was on it."], ["The ferry came in. "], [""]];
  for (const text of undone) {
    await page.keyboard.press("Meta+z");
    expect(await blocks(page)).toEqual(text);
  }
  for (let i = 0; i < 3; i++) await page.keyboard.press("Meta+Shift+z");
  expect(await blocks(page)).toEqual(["The ferry came in. Nobody was on it.", "She waited"]);
});

test("a chapter opens again where the writer was, also after a reload", async ({ page, api }) => {
  const { id } = await api.createBook("Where I was");
  const [first] = await api.tree(id);
  const second = await api.addNode(id, { title: "Second" });
  await api.write(first.id, prose(3_000));
  await api.write(second.id, ["Short."]);
  await openBook(page, id, first.id);
  // Nothing is remembered yet, so it opens at the top.
  expect(await scrolled(page)).toBe(0);
  const middle = manuscript(page).locator("p").nth(15);
  await middle.scrollIntoViewIfNeeded();
  await middle.click();
  await page.keyboard.press("Meta+ArrowRight");
  await page.keyboard.type("Here");
  const [top, line] = [await scrolled(page), await caretTop(page)];
  expect(top).toBeGreaterThan(100);

  await row(page, /Second, /).click();
  await expect(manuscript(page)).toHaveText("Short.");
  await page.waitForTimeout(400);
  await row(page, /^Chapter 1, /).click();
  await expect(manuscript(page)).toBeFocused();
  await expect.poll(() => scrolled(page)).toBeGreaterThan(100);
  expect(Math.abs((await caretTop(page)) - line)).toBeLessThanOrEqual(2);
  await page.keyboard.type(" again");
  await expect(manuscript(page)).toContainText("Here again");

  await page.waitForTimeout(400);
  await page.reload();
  await expect(manuscript(page)).toBeFocused();
  await expect.poll(() => scrolled(page)).toBeGreaterThan(100);
  expect(Math.abs((await caretTop(page)) - line)).toBeLessThanOrEqual(2);

  // Text that comes in above from another device does not move the place.
  await page.goto("/");
  const doc = await api.document(first.id);
  doc.getXmlFragment(YJS_FIELD).insert(0, Array.from({ length: 5 }, (_, i) => {
    const paragraph = new Y.XmlElement("paragraph");
    paragraph.insert(0, [new Y.XmlText(`From the phone ${i}.`)]);
    return paragraph;
  }));
  await api.call("POST", `/api/documents/${first.id}/sync`, {
    update: toBase64(Y.encodeStateAsUpdate(doc)), stateVector: toBase64(Y.encodeStateVector(doc)), day: localDay(),
  });
  await openBook(page, id, first.id);
  await expect(manuscript(page)).toBeFocused();
  await expect(manuscript(page)).toContainText("From the phone 4.");
  expect(Math.abs((await caretTop(page)) - line)).toBeLessThanOrEqual(2);
  await page.keyboard.type(" and on");
  await expect(manuscript(page)).toContainText("Here again and on");
});

test("a click low on the page of a short chapter writes at the end", async ({ page, api, openBrowser }) => {
  const { id } = await api.createBook("Low click");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, ["Short."]);
  await openBook(page, id);
  await row(page, /^Chapter 1, /).focus();
  const sheet = (await manuscript(page).locator("xpath=../../..").boundingBox())!;
  for (const y of [500, 700, 880]) {
    await row(page, /^Chapter 1, /).focus();
    await page.mouse.click(sheet.x + sheet.width / 2, y);
    await expect(manuscript(page)).toBeFocused();
    await page.keyboard.type("!");
  }
  expect(await blocks(page)).toEqual(["Short.!!!"]);
  await expectSaved(page, api, chapter.id, "Short.!!!");

  const phone = await (await openBrowser({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
  await openBook(phone, id);
  for (const y of [420, 700]) {
    await phone.evaluate(() => (document.activeElement as HTMLElement).blur());
    await phone.touchscreen.tap(190, y);
    await expect(manuscript(phone)).toBeFocused();
    await phone.keyboard.type("?");
  }
  expect(await blocks(phone)).toEqual(["Short.!!!??"]);
});

test("closing a panel goes back to the text, at the same height", async ({ page, api }) => {
  const { id } = await api.createBook("Panels");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, prose(3_000));
  await page.setViewportSize({ width: 1280, height: 720 });
  await openBook(page, id);
  const middle = manuscript(page).locator("p").nth(15);
  await middle.scrollIntoViewIfNeeded();
  await middle.click();
  let line = await caretTop(page);
  const same = async () => expect(Math.abs((await caretTop(page)) - line)).toBeLessThanOrEqual(2);
  const goals = page.getByRole("complementary", { name: "Goals" });
  const ways = [
    () => page.getByRole("button", { name: "Close", exact: true }).click(),
    () => page.keyboard.press("Escape"),
    () => page.getByRole("group", { name: "Tools" }).getByRole("button", { name: "Goals" }).click(),
  ];
  for (const [i, close] of ways.entries()) {
    await openTool(page, "Goals");
    await expect(goals).toBeVisible();
    await same();
    await close();
    await expect(goals).toHaveCount(0);
    await expect(manuscript(page)).toBeFocused();
    await same();
    await page.keyboard.type(`Hello there ${i}. `);
    line = await caretTop(page);
  }
  await expect(manuscript(page)).toContainText("Hello there 0. Hello there 1. Hello there 2. ");

  // The chapter list keeps the focus.
  await openTool(page, "Goals");
  await row(page, /^Chapter 1, /).focus();
  await page.keyboard.press("Meta+Alt+]");
  await expect(goals).toHaveCount(0);
  await expect(row(page, /^Chapter 1, /)).toBeFocused();
});

test("a search closes at its match, and looks for the same selected word again", async ({ page, api }) => {
  const { id } = await api.createBook("Search and back");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, ["A lantern here.", "And a lantern"]);
  await openBook(page, id);
  const find = page.getByRole("searchbox", { name: "Find" });
  for (let i = 0; i < 2; i++) {
    // The editor puts its old selection back a moment after it gets the focus.
    await manuscript(page).focus();
    await page.waitForTimeout(50);
    await toEnd(page);
    await page.keyboard.press("Alt+Shift+ArrowLeft");
    await page.keyboard.press("Meta+f");
    await expect(find).toHaveValue("lantern");
    await find.fill("something else");
  }
  await find.fill("lantern");
  await expect(page.getByText(/^[12] of 2$/)).toBeVisible();
  await find.press("Enter");
  if (await page.getByText("2 of 2").isVisible()) await find.press("Enter");
  await expect(page.getByText("1 of 2")).toBeVisible();
  await find.press("Escape");
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("s");
  expect(await blocks(page)).toEqual(["A lanterns here.", "And a lantern"]);
});

test("after a search, closing the panel leaves the cursor where the writer went on writing", async ({ page, api }) => {
  const { id } = await api.createBook("Search and write on");
  const [chapter] = await api.tree(id);
  await openBook(page, id);
  const find = page.getByRole("searchbox", { name: "Find" });
  const ways = [
    () => page.keyboard.press("Meta+Alt+]"),
    () => page.getByRole("button", { name: "Close", exact: true }).click(),
    () => page.getByRole("group", { name: "Tools" }).getByRole("button", { name: "Search" }).click(),
  ];
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("A lantern here.\nThe end.");
  await expectSaved(page, api, chapter.id, "A lantern here.\nThe end.");
  for (const close of ways) {
    await page.keyboard.press("Meta+f");
    await find.fill("lantern");
    await expect(page.getByText("1 of 1")).toBeVisible();
    // At the end of the last line, away from the match.
    const line = (await manuscript(page).locator("p").nth(1).boundingBox())!;
    await page.mouse.click(line.x + line.width - 5, line.y + line.height / 2);
    await expect(manuscript(page)).toBeFocused();
    await page.keyboard.type(" One");
    await close();
    await expect(find).toHaveCount(0);
    await expect(manuscript(page)).toBeFocused();
    await page.waitForTimeout(50);
    await page.keyboard.type(" two.");
  }
  expect(await blocks(page)).toEqual(["A lantern here.", "The end. One two. One two. One two."]);
});
