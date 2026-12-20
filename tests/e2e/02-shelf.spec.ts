import type { Page } from "@playwright/test";
import type { Project } from "@/lib/types";
import { SCREENS_DIR } from "./env";
import { expect, test, type Api } from "./fixtures";
import { manuscript, savedStatus } from "./workspace";

const PHONE = { width: 375, height: 812 };
/** A book in the covers view, and the same book as a spine. */
const cover = (page: Page, title: string) => page.getByRole("link", { name: title, exact: true });
const card = (page: Page, title: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
const spine = (page: Page, title: string) => page.getByRole("button", { name: new RegExp(`^${title}\\. `) });
const group = (page: Page, name: string) => page.getByRole("navigation", { name: "Book groups" }).getByRole("link", { name: new RegExp(`^${name} `) });
const titles = (page: Page) => page.getByRole("list", { name: "Books" }).getByRole("heading").allInnerTexts();

async function act(page: Page, title: string, action: string) {
  await page.getByRole("button", { name: `Actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
}

/** Several messages can be up at once, each with its own Undo. The newest with these words counts. */
const undoIn = (page: Page, message: string) =>
  page.getByText(message, { exact: true }).last().locator("xpath=ancestor::*[.//button][1]").getByRole("button", { name: "Undo", exact: true });

const onShelf = async (api: Api, id: string) => (await api.call<Project[]>("GET", "/api/projects?view=active")).find((book) => book.id === id);

const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

test("a new book opens ready to write, and the library shows it", async ({ page, api }) => {
  await api.startFresh();
  await page.goto("/");
  await page.getByRole("button", { name: "New book", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New book" });
  await expect(dialog.getByLabel("Title")).toBeFocused();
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
  await expect(savedStatus(page)).toBeVisible();

  await page.goto("/");
  await expect(card(page, "The Salt Road")).toContainText("4 of 30,000 words");
  await expect(card(page, "The Salt Road")).toContainText("1 chapter");
  await expect(card(page, "The Salt Road")).toContainText("Planning");
  await page.getByRole("button", { name: "Shelf", exact: true }).click();
  await spine(page, "The Salt Road").click();
  const details = page.getByRole("region", { name: "About The Salt Road" });
  await expect(details.getByText("4 of 30,000 words")).toBeVisible();
  await expect(details.getByText("Planning, novella")).toBeVisible();
  await expect(details.getByText("Opened today")).toBeVisible();
});

for (const way of ["browser Back", "links"] as const) {
  test(`edited details show in the library at once, through ${way}`, async ({ page, api }) => {
    const { id } = await api.createBook("Working Title", { genre: "Mystery" });
    await page.goto("/");
    await act(page, "Working Title", "Edit details");
    await expect(page).toHaveURL(`/projects/${id}/details`);
    await page.getByLabel("Genre").fill("Gothic");
    await page.getByLabel("Short description").fill("A house that keeps its guests.");
    await page.getByLabel("Status").selectOption("Editing");
    // Left straight after the last letter, before the save has gone out.
    await page.getByLabel("Title", { exact: true }).fill("The Long Gallery");
    if (way === "browser Back") await page.goBack();
    else {
      await page.getByRole("link", { name: "Back to the book" }).click();
      await expect(manuscript(page)).toBeVisible();
      await page.getByRole("link", { name: /Library|Shelf/ }).first().click();
    }
    await expect(page).toHaveURL("/");
    await expect(cover(page, "The Long Gallery")).toBeVisible({ timeout: 3_000 });
    await expect(card(page, "The Long Gallery")).toContainText("Editing, Gothic");
    await expect(card(page, "The Long Gallery")).toContainText("A house that keeps its guests.");
    await expect(cover(page, "Working Title")).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Genre" }).getByRole("option")).toHaveText(["Any genre", "Gothic"]);
    await expect.poll(async () => (await onShelf(api, id))?.title).toBe("The Long Gallery");
    await page.reload();
    await expect(cover(page, "The Long Gallery")).toBeVisible();
  });
}

test("archive, delete, undo and restore in the covers view", async ({ page, api }) => {
  // Deleted books of earlier runs stay in the Deleted list, so this one needs a name of its own.
  const title = `Move Me ${Date.now()}`;
  await api.createBook("Keep Me");
  await api.createBook(title);
  await page.goto("/");

  await act(page, title, "Archive");
  await expect(cover(page, title)).toHaveCount(0);
  await undoIn(page, `Archived "${title}".`).click();
  await expect(cover(page, title)).toBeVisible();
  await act(page, title, "Archive");
  await expect(cover(page, title)).toHaveCount(0);
  await group(page, "Archived").click();
  await expect(card(page, title)).toContainText("Archived");
  await act(page, title, "Unarchive");
  await expect(page.getByText("No archived books.")).toBeVisible();

  await group(page, "All").click();
  await act(page, title, "Delete");
  await expect(cover(page, title)).toHaveCount(0);
  await undoIn(page, `Deleted "${title}".`).click();
  await expect(cover(page, title)).toBeVisible();
  await act(page, title, "Delete");
  await expect(cover(page, title)).toHaveCount(0);
  await group(page, "Deleted").click();
  await page.getByRole("button", { name: `Restore ${title}` }).click();
  await expect(card(page, title)).toHaveCount(0);
  await group(page, "All").click();
  await expect(cover(page, title)).toBeVisible();
  await expect(cover(page, "Keep Me")).toBeVisible();
});

test("archive, delete and restore on the shelf", async ({ page, api }) => {
  const title = `Spine ${Date.now()}`;
  await api.createBook(title);
  await page.goto("/");
  await page.getByRole("button", { name: "Shelf", exact: true }).click();
  await spine(page, title).click();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(spine(page, title)).toHaveCount(0);
  await group(page, "Archived").click();
  await spine(page, title).click();
  await page.getByRole("button", { name: "Unarchive" }).click();
  await group(page, "All").click();
  await spine(page, title).click();
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(spine(page, title)).toHaveCount(0);
  await group(page, "Deleted").click();
  await spine(page, title).click();
  await page.getByRole("region", { name: `About ${title}` }).getByRole("button", { name: "Restore", exact: true }).click();
  await group(page, "All").click();
  await expect(spine(page, title)).toBeVisible();
});

test("status groups, search, genre and sort, kept by reload and Back", async ({ page, api, allowed }) => {
  // Chrome sometimes asks for this old icon while a page is being left. The app has an SVG icon only.
  allowed.push(/ 404 .*\/favicon\.ico/);
  await api.createBook("Winter Harbour", { genre: "Mystery", status: "drafting" });
  await api.createBook("A Quiet Orchard", { synopsis: "Two sisters and a lighthouse.", status: "editing", genre: "mystery" });
  await api.createBook("Salt", { status: "completed", genre: "Poetry" });
  await page.goto("/");
  await expect(page.getByRole("combobox", { name: "Genre" }).getByRole("option")).toHaveText(["Any genre", "Mystery", "Poetry"], { ignoreCase: true });
  const search = page.getByRole("searchbox");
  for (const [words, found, gone] of [
    ["harbour", "Winter Harbour", "A Quiet Orchard"],
    ["POETRY", "Salt", "A Quiet Orchard"],
    ["lighthouse", "A Quiet Orchard", "Winter Harbour"],
  ]) {
    await search.fill(words);
    await expect(cover(page, found)).toBeVisible();
    await expect(cover(page, gone)).toHaveCount(0);
  }
  await search.fill("zebra");
  await expect(page.getByText("No book matches this search.")).toBeVisible();
  await page.getByRole("button", { name: "Clear the search" }).click();
  await expect(search).toHaveValue("");

  await page.getByLabel("Sort by").selectOption("Title");
  await expect.poll(() => titles(page)).toEqual(["A Quiet Orchard", "Salt", "Winter Harbour"]);
  await page.getByRole("combobox", { name: "Genre" }).selectOption({ index: 1 });
  await expect.poll(() => titles(page)).toEqual(["A Quiet Orchard", "Winter Harbour"]);
  await search.fill("quiet");
  await expect(page).toHaveURL(/q=quiet/);
  await page.getByRole("button", { name: "Shelf", exact: true }).click();
  await page.reload();
  await expect(search).toHaveValue("quiet");
  await expect(page.getByLabel("Sort by")).toHaveValue("title");
  await expect(spine(page, "A Quiet Orchard")).toBeVisible();
  await expect(spine(page, "Winter Harbour")).toHaveCount(0);
  await page.getByRole("button", { name: "Covers", exact: true }).click();
  await search.fill("");
  await page.getByRole("combobox", { name: "Genre" }).selectOption("");

  await expect(group(page, "All")).toHaveText("All 3");
  await group(page, "Editing").click();
  await expect.poll(() => titles(page)).toEqual(["A Quiet Orchard"]);
  await act(page, "A Quiet Orchard", "Change status");
  await page.getByRole("dialog", { name: "Change status" }).getByRole("button", { name: "Completed" }).click();
  await expect(page.getByText("No books in editing.")).toBeVisible();
  await group(page, "Completed").click();
  await expect.poll(() => titles(page)).toEqual(["A Quiet Orchard", "Salt"]);
  await page.goBack();
  await expect(group(page, "Editing")).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect.poll(() => titles(page)).toEqual(["A Quiet Orchard", "Salt", "Winter Harbour"]);

  await cover(page, "Salt").click();
  await expect(manuscript(page)).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel("Sort by")).toHaveValue("title");
});

test("sixty books stay quick and fit a phone", async ({ page, api }) => {
  test.setTimeout(120_000);
  for (let i = 1; i <= 60; i++) {
    await api.createBook(i % 7 ? `Book ${i}` : `Book ${i} with a title so long that it can never fit on one line of a card`, {
      genre: ["Mystery", "Fantasy", ""][i % 3], cloth: (["bottle", "oxblood", "navy", "ochre", "plum", "slate"] as const)[i % 6],
      status: (["idea", "drafting", "editing", "completed"] as const)[i % 4], targetWords: i % 2 ? 80_000 : null,
      description: i % 5 ? "" : "Two sisters walk north along the coast.",
    });
  }
  await page.goto("/");
  await expect(group(page, "All")).toHaveText("All 60");
  await expect(page.getByRole("list", { name: "Books" }).getByRole("heading")).toHaveCount(60);
  await page.screenshot({ path: `${SCREENS_DIR}/library-60-covers-1440.png` });
  const took = await page.evaluate(async () => {
    const input = document.querySelector<HTMLInputElement>("input[type=search]")!;
    const started = performance.now();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Book 59");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    while (document.querySelectorAll("ul[aria-label=Books] > li").length !== 1) await new Promise(requestAnimationFrame);
    return performance.now() - started;
  });
  expect(took).toBeLessThan(500);
  await page.getByRole("searchbox").fill("");
  await page.getByRole("button", { name: "Shelf", exact: true }).click();
  await expect(page.getByRole("list", { name: "Books" }).getByRole("listitem")).toHaveCount(60);
  await page.screenshot({ path: `${SCREENS_DIR}/library-60-shelf-1440.png` });

  await page.setViewportSize(PHONE);
  await noSidewaysScroll(page);
  await page.screenshot({ path: `${SCREENS_DIR}/library-60-shelf-375.png` });
  await page.getByRole("button", { name: "Covers", exact: true }).click();
  await noSidewaysScroll(page);
  await page.screenshot({ path: `${SCREENS_DIR}/library-60-covers-375.png` });
});

test("what an empty library and empty groups say", async ({ page, api }) => {
  await api.startFresh();
  await page.goto("/");
  const first = page.getByRole("button", { name: /Start (a new|your first) book/ });
  await expect(first).toBeVisible();
  await page.screenshot({ path: `${SCREENS_DIR}/library-empty-1440.png` });
  await page.setViewportSize(PHONE);
  await noSidewaysScroll(page);
  await page.screenshot({ path: `${SCREENS_DIR}/library-empty-375.png` });
  await first.click();
  await expect(page.getByRole("dialog", { name: "New book" })).toBeVisible();
  await page.screenshot({ path: `${SCREENS_DIR}/new-book-375.png` });
  await page.keyboard.press("Escape");

  await api.createBook("Only one");
  await page.goto("/?view=drafting");
  await expect(page.getByText("No books in drafting.")).toBeVisible();
  await page.getByRole("button", { name: "Show all books" }).click();
  await expect(cover(page, "Only one")).toBeVisible();
  await page.goto("/?view=archived");
  await expect(page.getByText("No archived books.")).toBeVisible();
});

test("the shelf works from the keyboard", async ({ page, api }) => {
  await api.createBook("First");
  await api.createBook("Second");
  await page.goto("/");
  await page.getByRole("button", { name: "Shelf", exact: true }).click();
  await page.getByLabel("Sort by").selectOption("Title");
  await expect(page.getByRole("list", { name: "Books" }).getByRole("button").first()).toHaveAccessibleName(/^First/);
  await spine(page, "First").focus();
  await page.keyboard.press("ArrowRight");
  await expect(spine(page, "Second")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "About Second" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "About Second" })).toHaveCount(0);
  await expect(spine(page, "Second")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "About Second" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/projects\//);
  await expect(manuscript(page)).toBeVisible();
});

test("the library counts words typed just before leaving the book", async ({ page, api }) => {
  const { id } = await api.createBook("Left at once");
  await page.goto(`/projects/${id}`);
  await manuscript(page).focus();
  await page.keyboard.type("It began with rain.");
  await page.getByRole("link", { name: /Library|Shelf/ }).first().click();
  await expect(card(page, "Left at once")).toContainText("4 words");
});
