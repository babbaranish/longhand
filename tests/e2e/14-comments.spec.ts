import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { docxSource, docxText, download, pdfText } from "./files";
import { expect, test, type Api } from "./fixtures";
import { prose } from "./prose";
import { expectSaved, manuscript, openBook, openTool, row, savedStatus, toEnd, undoIn, UNREACHABLE } from "./workspace";

const TEXT = "The lamp was lit. She waited by the old harbour wall";
const highlight = (page: Page) => manuscript(page).locator(".comment");
const panel = (page: Page) => page.getByRole("list", { name: "Comments", exact: true });

async function book(api: Api, title: string, paragraphs = [TEXT]) {
  const { id } = await api.createBook(title);
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, paragraphs);
  return { id, chapter: chapter.id };
}

/** Selects the last words of the chapter. */
async function selectLast(page: Page, words: number) {
  await toEnd(page);
  for (let i = 0; i < words; i++) await page.keyboard.press("Alt+Shift+ArrowLeft");
}

async function comment(page: Page, words: number, text: string) {
  await selectLast(page, words);
  await page.keyboard.press("Meta+Alt+a");
  await page.getByLabel("New comment").fill(text);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel(page).getByText(text)).toBeVisible();
}

test("a comment made beside the selection or from the toolbar is kept, and adds no words", async ({ page, api }) => {
  const { id, chapter } = await book(api, "Comments");
  await openBook(page, id);
  await selectLast(page, 2);
  await page.locator(".comment-button").getByRole("button").click();
  await page.getByLabel("New comment").fill("Which wall is this?");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(highlight(page)).toHaveText("harbour wall");

  await manuscript(page).locator("p").click();
  await page.waitForTimeout(200);
  await page.keyboard.press("Meta+ArrowUp");
  await page.waitForTimeout(200);
  for (let i = 0; i < 2; i++) await page.keyboard.press("Alt+Shift+ArrowRight");
  await page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: "Comment", exact: true }).click();
  await page.getByLabel("New comment").fill("Who lit it?");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(highlight(page)).toHaveText(["The lamp", "harbour wall"]);
  await expect(page.getByRole("banner").getByText(/^11 words.*, 11 in the book$/)).toBeVisible();
  await expectSaved(page, api, chapter, TEXT);

  await page.reload();
  await expect(highlight(page)).toHaveText(["The lamp", "harbour wall"]);
  // The panel was open before the reload, so it is open again.
  await expect(panel(page).getByRole("listitem")).toHaveCount(2);
});

test("a comment can be edited, resolved, reopened, and deleted with undo", async ({ page, api }) => {
  const { id } = await book(api, "Comment life");
  await openBook(page, id);
  await comment(page, 2, "Which wall?");
  const actions = page.getByRole("group", { name: "Comment on harbour wall" });
  await actions.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Edit comment").fill("The north wall?");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel(page).getByText("The north wall?")).toBeVisible();
  await actions.getByRole("button", { name: "Resolve" }).click();
  await expect(panel(page)).toHaveCount(0);
  await page.locator("summary", { hasText: /^Resolved/ }).click();
  await actions.getByRole("button", { name: "Reopen" }).click();
  await expect(panel(page).getByText("The north wall?")).toBeVisible();
  await actions.getByRole("button", { name: "Delete" }).click();
  await expect(highlight(page)).toHaveCount(0);
  await undoIn(page, "Deleted the comment").click();
  await expect(highlight(page)).toHaveText("harbour wall");
  await expect(panel(page).getByText("The north wall?")).toBeVisible();
});

test("the shortcut with the cursor in commented words shows their comment", async ({ page, api }) => {
  const { id } = await book(api, "By shortcut");
  await openBook(page, id);
  await comment(page, 2, "Which wall?");
  await page.getByRole("button", { name: "Close" }).click();
  await toEnd(page);
  await page.waitForTimeout(200);
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(200);
  await page.keyboard.press("Meta+Alt+a");
  await expect(panel(page).locator("[aria-current]")).toContainText("Which wall?");
  await expect(page.getByLabel("New comment")).toHaveCount(0);
});

test("a deleted comment can be put back after another chapter was opened", async ({ page, api }) => {
  const { id, chapter } = await book(api, "Back again");
  await api.addNode(id, { title: "Second" });
  await openBook(page, id, chapter);
  await comment(page, 2, "Which wall?");
  await page.getByRole("group", { name: "Comment on harbour wall" }).getByRole("button", { name: "Delete" }).click();
  await expect(highlight(page)).toHaveCount(0);
  await row(page, /Second/).click();
  await expect(manuscript(page)).toHaveText("");
  await undoIn(page, "Deleted the comment").click();
  await row(page, /Chapter 1|Untitled/).first().click();
  await expect(highlight(page)).toHaveText("harbour wall");
  await expect(panel(page).getByText("Which wall?")).toBeVisible();
  await page.reload();
  await expect(highlight(page)).toHaveText("harbour wall");
});

test("a comment leads to its words, and the words lead to their comment", async ({ page, api }) => {
  const { id } = await book(api, "Far down", [...prose(4_000), TEXT]);
  await openBook(page, id);
  await comment(page, 2, "Down here");
  await page.getByRole("button", { name: "Close" }).click();
  await page.locator("#page").evaluate((element) => element.scrollTo(0, 0));
  await expect(highlight(page)).not.toBeInViewport();
  await openTool(page, "Comments");
  await panel(page).getByRole("button", { name: /harbour wall/ }).first().click();
  await expect(highlight(page)).toBeInViewport();
  await page.getByRole("button", { name: "Close" }).click();
  await highlight(page).click();
  await expect(page.getByRole("heading", { name: "Comments", exact: true, level: 2 })).toBeVisible();
  await expect(panel(page).locator("[aria-current]")).toContainText("Down here");
});

test("a press low on the page never moves it, whatever word is pressed", async ({ page, api }) => {
  test.setTimeout(180_000);
  const line = "The lamp was grammr lit. She waited by the old harbour wall";
  const { id } = await book(api, "Low click", [...prose(1_500), line, ...prose(1_500, 7)]);
  await openBook(page, id);
  const target = manuscript(page).locator("p", { hasText: "harbour wall" });
  await target.scrollIntoViewIfNeeded();
  await expect(page.locator(".check-spelling", { hasText: "grammr" })).toBeVisible({ timeout: 30_000 });
  await target.getByText("harbour").click({ position: { x: 5, y: 8 } });
  await page.keyboard.press("Meta+ArrowRight");
  await page.waitForTimeout(200);
  for (let i = 0; i < 2; i++) await page.keyboard.press("Alt+Shift+ArrowLeft");
  await page.waitForTimeout(200);
  await page.keyboard.press("Meta+Alt+a");
  await page.getByLabel("New comment").fill("Low on the page");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(highlight(page)).toHaveText("harbour wall");
  await page.getByRole("button", { name: "Close" }).click();

  const card = page.getByRole("group", { name: "Suggestions for grammr" });
  const wrong: string[] = [];
  for (const word of ["waited", "grammr", "harbour"]) for (const fromBottom of [4, 12, 40, 150]) for (const hold of [0, 90, 250]) {
    await page.locator("#page").evaluate((element) => element.scrollTo(0, 0));
    await manuscript(page).locator("p").first().click();
    // Puts the bottom of the word this far above the bottom of the window.
    const at = await target.evaluate((paragraph, { word, fromBottom }) => {
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode() as Text;
      while (!node.data.includes(word)) node = walker.nextNode() as Text;
      const range = document.createRange();
      range.setStart(node, node.data.indexOf(word));
      range.setEnd(node, node.data.indexOf(word) + word.length);
      const host = document.getElementById("page")!;
      host.scrollTop += range.getBoundingClientRect().bottom - (innerHeight - fromBottom);
      const box = range.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2, top: host.scrollTop };
    }, { word, fromBottom });
    await page.waitForTimeout(150);
    const top = () => page.locator("#page").evaluate((element) => element.scrollTop);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.waitForTimeout(hold);
    const moved = Math.round((await top()) - at.top);
    await page.mouse.up();
    const faults = moved ? [`page moved ${moved} px`] : [];
    if (word === "grammr" && !(await card.waitFor({ timeout: 1_500 }).then(() => true, () => false))) faults.push("no card");
    if (word === "harbour" && !(await panel(page).locator("[aria-current]").waitFor({ timeout: 1_500 }).then(() => true, () => false))) faults.push("comment not opened");
    await page.waitForTimeout(150);
    if (word === "waited" && !moved && Math.abs((await top()) - at.top) > 1) faults.push("page moved after the release");
    const caret = await target.evaluate((paragraph) => {
      const selection = getSelection()!;
      if (!paragraph.contains(selection.focusNode)) return { selected: selection.toString(), offset: -1 };
      const before = document.createRange();
      before.setStart(paragraph, 0);
      before.setEnd(selection.focusNode!, selection.focusOffset);
      return { selected: selection.toString(), offset: before.toString().length };
    });
    const start = line.indexOf(word);
    if (caret.selected) faults.push(`selected "${caret.selected.slice(0, 40)}"`);
    if (caret.offset < start || caret.offset > start + word.length) faults.push(`caret at ${caret.offset}, not in the word`);
    if (faults.length) wrong.push(`${word}, ${fromBottom} px from the bottom, held ${hold} ms: ${faults.join(", ")}`);
    if (await card.isVisible()) await page.keyboard.press("Escape");
    const close = page.getByRole("button", { name: "Close" });
    if (await close.isVisible()) await close.click();
  }
  expect(wrong).toEqual([]);
});

test("a comment outlives its words and an older version", async ({ page, api }) => {
  const { id, chapter } = await book(api, "Outlives");
  await api.call("POST", `/api/documents/${chapter}/versions`, { name: "Before comments" });
  await openBook(page, id);
  await comment(page, 2, "Keep me");
  await selectLast(page, 2);
  await page.keyboard.press("Backspace");
  await expect(panel(page).getByText("Keep me")).toBeVisible();
  await expect(panel(page).getByText(/The text was deleted/)).toBeVisible();
  await openTool(page, "Versions");
  await page.getByRole("button", { name: /^Before comments/ }).click();
  await page.getByRole("button", { name: "Restore this version" }).click();
  await expect(manuscript(page)).toHaveText(TEXT);
  await openTool(page, "Comments");
  await expect(panel(page).getByText("Keep me")).toBeVisible();
});

test("a comment written offline reaches the server and a second browser", async ({ page, context, openBrowser, api, allowed }) => {
  test.setTimeout(90_000);
  allowed.push(UNREACHABLE);
  const { id } = await book(api, "Offline comment");
  const other = await (await openBrowser()).newPage();
  await openBook(other, id);
  await openTool(other, "Comments");
  await openBook(page, id);
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await comment(page, 2, "From the train");
  await context.setOffline(false);
  await expect(savedStatus(page)).toBeVisible({ timeout: 40_000 });
  await expect(panel(other).getByText("From the train")).toBeVisible({ timeout: 40_000 });
  await expect(highlight(other)).toHaveText("harbour wall");
});

test("exports hold the text but nothing of the comments", async ({ page, api }) => {
  const { id, chapter } = await book(api, "Exported");
  await openBook(page, id);
  await comment(page, 2, "Zanzibar remark");
  await expectSaved(page, api, chapter, TEXT);
  await page.goto(`/projects/${id}/details`);
  for (const [row, read] of [
    ["Plain text", (path: string) => readFileSync(path, "utf8")], ["Word document", docxText], ["PDF", pdfText],
    ["E-book", (path: string) => Object.values(unzipSync(new Uint8Array(readFileSync(path)))).map((bytes) => Buffer.from(bytes).toString("utf8")).join("\n")],
  ] as const) {
    const { path } = await download(page, row);
    expect(read(path), row).toContain("old harbour wall");
    expect(read(path), row).not.toContain("Zanzibar");
    if (row === "Word document") expect(docxSource(path)).not.toMatch(/Zanzibar|<w:highlight|<w:comment|<w:shd/);
  }
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("comments open in a sheet at the bottom", async ({ page, api }) => {
    const { id } = await book(api, "Phone");
    await openBook(page, id);
    await selectLast(page, 2);
    await page.locator(".comment-button").getByRole("button").click();
    await page.getByLabel("New comment").fill("On the phone");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(panel(page).getByText("On the phone")).toBeVisible();
    const heading = (await page.getByRole("heading", { name: "Comments", exact: true, level: 2 }).boundingBox())!;
    expect(heading.y).toBeGreaterThan(844 * 0.25);
  });
});
