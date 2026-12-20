import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { docxSource, docxText, download, pdfText } from "./files";
import { expect, test, type Api } from "./fixtures";
import { prose } from "./prose";
import { expectSaved, manuscript, openBook, openTool, toEnd, undoIn, UNREACHABLE } from "./workspace";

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
  await expect(page.getByText("11 words here, 11 in the book").first()).toBeVisible();
  await expectSaved(page, api, chapter, TEXT);

  await page.reload();
  await expect(highlight(page)).toHaveText(["The lamp", "harbour wall"]);
  await openTool(page, "Comments");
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

test("a comment leads to its words, and the words lead to their comment", async ({ page, api }) => {
  const { id } = await book(api, "Far down", [...prose(4_000), TEXT]);
  await openBook(page, id);
  await comment(page, 2, "Down here");
  await page.getByRole("button", { name: "Close" }).click();
  await manuscript(page).focus();
  await page.keyboard.press("Meta+ArrowUp");
  await expect(highlight(page)).not.toBeInViewport();
  await openTool(page, "Comments");
  await panel(page).getByRole("button", { name: /harbour wall/ }).first().click();
  await expect(highlight(page)).toBeInViewport();
  await page.getByRole("button", { name: "Close" }).click();
  await highlight(page).click();
  await expect(page.getByRole("heading", { name: "Comments", exact: true, level: 2 })).toBeVisible();
  await expect(panel(page).locator("[aria-current]")).toContainText("Down here");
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
  await expect(page.getByText("Saved", { exact: true })).toBeVisible({ timeout: 40_000 });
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
