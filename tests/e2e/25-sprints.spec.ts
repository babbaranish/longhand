import { expect, test } from "./fixtures";
import { openBook, openTool, row, toEnd } from "./workspace";

const RESULT = /^Writing sprint done: 7 words in 25 minutes$/;

test("a writing sprint counts the book's words from its start, across chapters and reloads, and ends on time", async ({ page, api }) => {
  const { id } = await api.createBook("Sprint");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, ["Once upon a time."]);
  const birch = await api.addNode(id, { title: "Birch" });
  await page.clock.install();
  await openBook(page, id);
  await openTool(page, "Goals");

  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByText(/^2[45]:\d\d$/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Writing sprint, 2[45] minutes left$/ })).toBeVisible();

  await toEnd(page);
  await page.keyboard.type(" one two three four five");
  await expect(page.getByText("5 words so far", { exact: true })).toBeVisible();

  await row(page, /Birch/).click();
  await toEnd(page);
  await page.keyboard.type(" six seven");
  await expect(page.getByText("7 words so far", { exact: true })).toBeVisible();
  await expect.poll(() => api.text(birch.id)).toContain("seven");

  await page.clock.fastForward("01:00");
  // The panel is still open.
  await page.reload();
  await expect(page.getByText("7 words so far", { exact: true })).toBeVisible();
  await expect(page.getByText(/^23:\d\d$|^24:\d\d$/)).toBeVisible();

  await page.clock.fastForward("25:00");
  await expect(page.getByText("7 words in 25 minutes", { exact: true })).toBeVisible();
  await expect(page.getByText(RESULT)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Writing sprint, / })).toHaveCount(0);

  await toEnd(page);
  await page.keyboard.type(" eight nine");
  await expect(page.getByText("7 words in 25 minutes", { exact: true })).toBeVisible();

  // The panel is still open.
  await page.reload();
  await expect(page.getByText("7 words in 25 minutes", { exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Writing sprint done" })).toHaveCount(0);
  await expect(page.getByText("Writing sprint done")).toHaveCount(0);
});

test("ending a writing sprint early keeps the words counted so far", async ({ page, api }) => {
  const { id } = await api.createBook("Early");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, ["Here."]);
  await page.clock.install();
  await openBook(page, id);
  await openTool(page, "Goals");

  await page.getByRole("group", { name: "Length" }).getByRole("button", { name: "15 minutes" }).click();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await toEnd(page);
  await page.keyboard.type(" ten eleven");
  await expect(page.getByText("2 words so far", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "End now", exact: true }).click();
  await expect(page.getByText(/^2 words in 1 minute$/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Writing sprint, / })).toHaveCount(0);

  await toEnd(page);
  await page.keyboard.type(" twelve");
  await page.clock.fastForward("15:00");
  await expect(page.getByText("2 words in 1 minute", { exact: true })).toBeVisible();
});
