import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { expectSaved, manuscript, openBook, openTool, row, toEnd, undoIn } from "./workspace";

const findBox = (page: Page) => page.getByRole("searchbox", { name: "Find" });
/** The paragraph with the match that the search is at. */
const active = (page: Page) => manuscript(page).locator("p").filter({ has: page.locator(".search-active") });

test("find in the chapter", async ({ page, api }) => {
  const { id } = await api.createBook("Find");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, ["The sea was loud.", "Seaweed and the Sea."]);
  await openBook(page, id);
  await manuscript(page).focus();
  await page.keyboard.press("Meta+f");
  const find = page.getByRole("searchbox", { name: "Find" });
  await expect(find).toBeFocused();
  await find.fill("sea");
  await expect(page.getByText("1 of 3")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText("2 of 3")).toBeVisible();
  await page.getByRole("switch", { name: "Whole words" }).click();
  await expect(page.getByText(/of 2$/)).toBeVisible();
  await page.getByRole("switch", { name: "Match case" }).click();
  await expect(page.getByText(/of 1$/)).toBeVisible();
});

test("replace across chapters shows a preview, keeps a version and can be restored", async ({ page, api }) => {
  const { id } = await api.createBook("Replace");
  const [first] = await api.tree(id);
  const second = await api.addNode(id, { title: "Second" });
  const third = await api.addNode(id, { title: "Third" });
  await api.write(first.id, ["Marta waited. Marta slept."]);
  await api.write(second.id, ["Nobody saw Marta."]);
  await api.write(third.id, ["Marta again."]);
  await openBook(page, id, first.id);
  await openTool(page, "Search");
  await page.getByRole("button", { name: "Whole book" }).click();
  await page.getByRole("searchbox", { name: "Find" }).fill("Marta");
  const excerpt = page.getByRole("button").filter({ has: page.locator("mark") }).filter({ hasText: "Nobody saw" });
  await expect(excerpt).toBeVisible();
  // innerText is what is drawn: the space before the found word must be there.
  await expect.soft(excerpt).toHaveText("Nobody saw Marta.", { useInnerText: true });
  await page.getByRole("checkbox", { name: /Third/ }).uncheck();
  await page.getByRole("button", { name: "Show replace" }).click();
  await page.getByLabel("Replace with").fill("Ines");
  await page.getByRole("button", { name: "Replace 3 in 2 chapters" }).click();
  const dialog = page.getByRole("dialog", { name: "Replace in chapters" });
  await expect(dialog.getByText('3 matches of "Marta" will be replaced with "Ines" in 2 chapters.')).toBeVisible();
  expect(await api.text(first.id)).toBe("Marta waited. Marta slept.");
  await dialog.getByRole("button", { name: "Replace 3 in 2 chapters" }).click();
  await expect(page.getByText("Replaced 3 in 2 chapters")).toBeVisible();
  await expect(manuscript(page)).toHaveText("Ines waited. Ines slept.");
  expect(await api.text(second.id)).toBe("Nobody saw Ines.");
  expect(await api.text(third.id)).toBe("Marta again.");

  await openTool(page, "Versions");
  await page.getByRole("button", { name: /^Before replacing words/ }).click();
  await expect(page.getByRole("article")).toHaveText("Marta waited. Marta slept.");
  await page.getByRole("button", { name: "Restore this version" }).click();
  await expect(manuscript(page)).toHaveText("Marta waited. Marta slept.");
  await expectSaved(page, api, first.id, "Marta waited. Marta slept.");
});

test("versions: save one, see what changed, look at it and restore it", async ({ page, api }) => {
  const { id } = await api.createBook("Versions");
  const [chapter] = await api.tree(id);
  await openBook(page, id);
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("The first draft.");
  await openTool(page, "Versions");
  await page.getByLabel("Name this version").fill("Before the rewrite");
  await page.getByRole("button", { name: "Save this version" }).click();
  await expect(page.getByRole("button", { name: /^Before the rewrite/ })).toBeVisible();

  await toEnd(page);
  await page.keyboard.type(" Then much more was written.");
  await page.keyboard.press("Meta+s");
  const newer = page.getByRole("button", { name: /^Saved by you/ });
  await expect(newer).toContainText("8 words, +5");

  await page.getByRole("button", { name: /^Before the rewrite/ }).click();
  await expect(page.getByRole("article")).toHaveText("The first draft.");
  await page.getByRole("button", { name: "Restore this version" }).click();
  await expect(manuscript(page)).toHaveText("The first draft.");
  await expectSaved(page, api, chapter.id, "The first draft.");
  await page.getByRole("button", { name: "Back to list" }).click();
  await page.getByRole("button", { name: /^Before restoring an older version/ }).click();
  await expect(page.getByRole("article")).toHaveText("The first draft. Then much more was written.");
  await page.getByRole("button", { name: "Restore this version" }).click();
  await expectSaved(page, api, chapter.id, "The first draft. Then much more was written.");
  await page.reload();
  await expect(manuscript(page)).toHaveText("The first draft. Then much more was written.");
});

test("a book search result opens its chapter at that match and keeps the results", async ({ page, api }) => {
  const { id } = await api.createBook("Results");
  const second = await api.addNode(id, { title: "Second" });
  await api.write(second.id, ["A lantern on the pier.", "Another lantern swung.", "The last lantern went out."]);
  await openBook(page, id);
  await openTool(page, "Search");
  const wholeBook = page.getByRole("button", { name: "Whole book" });
  await wholeBook.click();
  await findBox(page).fill("lantern");
  // In the order of the text. An excerpt also shows some of its neighbours, so its words do not tell which one it is.
  const result = (index: number) => page.getByRole("button").filter({ has: page.locator("mark") }).nth(index);
  await result(1).click();
  await expect(row(page, /Second, /)).toHaveAttribute("aria-selected", "true");
  await expect(active(page)).toHaveText("Another lantern swung.");
  await expect(wholeBook).toHaveAttribute("aria-pressed", "true");
  // The next one is in the chapter that is open now.
  await result(2).click();
  await expect(active(page)).toHaveText("The last lantern went out.");
  await result(0).click();
  await expect(active(page)).toHaveText("A lantern on the pier.");
});

test("undo a whole-book replace, but not in a chapter that changed since", async ({ page, api }) => {
  const { id } = await api.createBook("Undo a replace");
  const [first] = await api.tree(id);
  const second = await api.addNode(id, { title: "Second" });
  await api.write(first.id, ["The old captain slept. We saw the old captain."]);
  await api.write(second.id, ["THE OLD CAPTAIN!"]);
  await openBook(page, id, first.id);
  await openTool(page, "Search");
  await page.getByRole("button", { name: "Whole book" }).click();
  await page.getByRole("button", { name: "Show replace" }).click();
  await page.getByLabel("Replace with").fill("the skipper");
  const replace = async () => {
    await findBox(page).fill("the old captain");
    await page.getByRole("button", { name: "Replace 3 in 2 chapters" }).click();
    await page.getByRole("dialog", { name: "Replace in chapters" }).getByRole("button", { name: "Replace 3 in 2 chapters" }).click();
    await expect(manuscript(page)).toHaveText("The skipper slept. We saw the skipper.");
    expect(await api.text(second.id)).toBe("THE SKIPPER!");
  };

  await replace();
  await undoIn(page, "Replaced 3 in 2 chapters").click();
  await expect(page.getByText("Undone in 2 chapters.")).toBeVisible();
  await expect(manuscript(page)).toHaveText("The old captain slept. We saw the old captain.");
  expect(await api.text(first.id)).toBe("The old captain slept. We saw the old captain.");
  expect(await api.text(second.id)).toBe("THE OLD CAPTAIN!");

  await replace();
  await api.write(second.id, ["Newer words."]);
  await undoIn(page, "Replaced 3 in 2 chapters").click();
  await expect(page.getByText("Undone in 1 chapter. 1 chapter changed since then and was left alone.")).toBeVisible();
  await expect(manuscript(page)).toHaveText("The old captain slept. We saw the old captain.");
  expect(await api.text(second.id)).toBe("THE SKIPPER!\nNewer words.");
});

test("replace all in the chapter keeps capitals and is one undo step", async ({ page, api }) => {
  const { id } = await api.createBook("Replace all");
  const [chapter] = await api.tree(id);
  const before = "The cat saw the cat. THE CAT!";
  await api.write(chapter.id, [before]);
  await openBook(page, id);
  await openTool(page, "Search");
  await findBox(page).fill("the cat");
  const toggle = page.getByRole("button", { name: /^(Show|Hide) replace$/ });
  await expect(toggle).toHaveText("Show replace");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(toggle).toHaveText("Hide replace");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.getByLabel("Replace with").fill("a dog");
  await page.getByRole("button", { name: "Replace all 3" }).click();
  await expect(manuscript(page)).toHaveText("A dog saw a dog. A DOG!");
  await manuscript(page).focus();
  await page.keyboard.press("Meta+z");
  await expect(manuscript(page)).toHaveText(before);

  await page.getByRole("switch", { name: "Match case" }).click();
  await findBox(page).fill("The cat");
  await page.getByRole("button", { name: "Replace all 1" }).click();
  await expect(manuscript(page)).toHaveText("a dog saw the cat. THE CAT!");
  await toggle.click();
  await expect(page.getByLabel("Replace with")).toBeHidden();
});

test("Escape in the Find and Replace boxes closes the search", async ({ page, api }) => {
  const { id } = await api.createBook("Escape");
  await openBook(page, id);
  await openTool(page, "Search");
  await findBox(page).fill("sea");
  await findBox(page).press("Escape");
  await expect(findBox(page)).toBeHidden();
  await openTool(page, "Search");
  await page.getByRole("button", { name: "Show replace" }).click();
  await page.getByLabel("Replace with").press("Escape");
  await expect(findBox(page)).toBeHidden();
});

test("searching with a word selected looks for that word", async ({ page, api }) => {
  const { id } = await api.createBook("Selected");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, ["A lantern and a second lantern"]);
  await openBook(page, id);
  await toEnd(page);
  await page.keyboard.press("Alt+Shift+ArrowLeft");
  await page.keyboard.press("Meta+f");
  await expect(findBox(page)).toBeFocused();
  await expect(findBox(page)).toHaveValue("lantern");
  await expect(page.getByText("2 of 2")).toBeVisible();
  const selected = () => findBox(page).evaluate((box: HTMLInputElement) => box.value.slice(box.selectionStart ?? 0, box.selectionEnd ?? 0));
  expect(await selected()).toBe("lantern");
});
