import { expect, test } from "./fixtures";
import { expectSaved, manuscript, openBook, openTool, row, toEnd } from "./workspace";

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
  await page.getByRole("button", { name: "Replace", exact: true }).click();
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

test("a book search result opens its chapter", async ({ page, api }) => {
  const { id } = await api.createBook("Results");
  const second = await api.addNode(id, { title: "Second" });
  await api.write(second.id, ["A lantern on the pier."]);
  await openBook(page, id);
  await openTool(page, "Search");
  await page.getByRole("button", { name: "Whole book" }).click();
  await page.getByRole("searchbox", { name: "Find" }).fill("lantern");
  await page.getByRole("button", { name: "A lantern on the pier." }).click();
  await expect(row(page, /Second, /)).toHaveAttribute("aria-selected", "true");
  await expect(manuscript(page)).toHaveText("A lantern on the pier.");
  await expect(page.getByText("1 of 1")).toBeVisible();
});
