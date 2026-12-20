import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { manuscript } from "./workspace";

const book = (page: Page, title: string) => page.getByRole("button", { name: new RegExp(`^${title}\\. `) });

test("a new book opens ready to write", async ({ page, api }) => {
  await api.startFresh();
  await page.goto("/");
  await page.getByRole("button", { name: /Start your first book/ }).click();
  const dialog = page.getByRole("dialog", { name: "New book" });
  await dialog.getByRole("button", { name: "Start writing" }).click();
  await expect(dialog.getByText("Give the book a title.")).toBeVisible();
  await dialog.getByLabel("Title").fill("The Salt Road");
  await dialog.getByLabel("Type").selectOption("Novella");
  await expect(dialog.getByLabel("Target words")).toHaveValue("30,000");
  await dialog.getByLabel("Plum").check();
  await dialog.getByRole("button", { name: "Start writing" }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);

  const text = manuscript(page);
  await expect(text).toBeVisible();
  await text.click();
  await page.keyboard.type("It began with rain.");
  await expect(text).toContainText("It began with rain.");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  await page.goto("/");
  await book(page, "The Salt Road").click();
  const details = page.getByRole("region", { name: "About The Salt Road" });
  await expect(details.getByText("4 of 30,000 words")).toBeVisible();
  await expect(details.getByText("Idea, novella")).toBeVisible();
  await expect(details.getByText("Opened today")).toBeVisible();
});

test("archive, unarchive, delete and restore", async ({ page, api }) => {
  // Deleted books of earlier runs stay in the Deleted list, so this one needs a name of its own.
  const title = `Move Me ${Date.now()}`;
  await api.createBook("Keep Me");
  await api.createBook(title);
  await page.goto("/");

  await book(page, title).click();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page.getByText(`Archived "${title}".`)).toBeVisible();
  await expect(book(page, title)).toHaveCount(0);
  await page.getByRole("link", { name: "Archived" }).click();
  await book(page, title).click();
  await page.getByRole("button", { name: "Unarchive" }).click();
  await expect(book(page, title)).toHaveCount(0);

  await page.getByRole("link", { name: "On the shelf" }).click();
  await book(page, title).click();
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(book(page, title)).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).last().click();
  await expect(book(page, title)).toBeVisible();

  await book(page, title).click();
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(book(page, title)).toHaveCount(0);
  await page.getByRole("link", { name: "Deleted" }).click();
  await book(page, title).first().click();
  await page.getByRole("region", { name: `About ${title}` }).getByRole("button", { name: "Restore", exact: true }).click();
  await page.getByRole("link", { name: "On the shelf" }).click();
  await expect(book(page, title)).toBeVisible();
  await expect(book(page, "Keep Me")).toBeVisible();
});

test("search, status and sort", async ({ page, api }) => {
  await api.createBook("Winter Harbour", { genre: "Mystery", status: "drafting" });
  await api.createBook("A Quiet Orchard", { synopsis: "Two sisters and a lighthouse.", status: "editing" });
  await page.goto("/");
  const search = page.getByRole("searchbox");
  for (const [words, found, gone] of [
    ["harbour", "Winter Harbour", "A Quiet Orchard"],
    ["MYSTERY", "Winter Harbour", "A Quiet Orchard"],
    ["lighthouse", "A Quiet Orchard", "Winter Harbour"],
  ]) {
    await search.fill(words);
    await expect(book(page, found)).toBeVisible();
    await expect(book(page, gone)).toHaveCount(0);
  }
  await search.fill("zebra");
  await expect(page.getByText("No book matches this search and status.")).toBeVisible();
  await page.getByRole("button", { name: "Show all books" }).click();
  await page.getByLabel("Status").selectOption("Drafting");
  await expect(book(page, "Winter Harbour")).toBeVisible();
  await expect(book(page, "A Quiet Orchard")).toHaveCount(0);
  await page.getByLabel("Status").selectOption("Any status");
  await page.getByLabel("Sort by").selectOption("Title");
  await expect(page.getByRole("list", { name: "Books" }).getByRole("button").first()).toHaveAccessibleName(/^A Quiet Orchard/);
});

test("the shelf works from the keyboard", async ({ page, api }) => {
  await api.createBook("First");
  await api.createBook("Second");
  await page.goto("/");
  await page.getByLabel("Sort by").selectOption("Title");
  await book(page, "First").focus();
  await page.keyboard.press("ArrowRight");
  await expect(book(page, "Second")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "About Second" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "About Second" })).toHaveCount(0);
  await expect(book(page, "Second")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "About Second" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/projects\//);
  await expect(manuscript(page)).toBeVisible();
});

test("the shelf counts words typed just before leaving the book", async ({ page, api }) => {
  const { id } = await api.createBook("Left at once");
  await page.goto(`/projects/${id}`);
  await manuscript(page).focus();
  await page.keyboard.type("It began with rain.");
  await page.getByRole("link", { name: "Shelf" }).first().click();
  await expect(book(page, "Left at once")).toHaveAccessibleName(/, 4 words/);
});
