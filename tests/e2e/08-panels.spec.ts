import type { Entry } from "@/lib/types";
import { expect, test } from "./fixtures";
import { closeTool, manuscript, openBook, openTool, undoIn, UNREACHABLE } from "./workspace";

test("a character is created, edited, linked to a chapter and kept", async ({ page, api }) => {
  const { id } = await api.createBook("People");
  const harbour = await api.addNode(id, { title: "The Harbour" });
  await openBook(page, id);
  await openTool(page, "Characters");
  await expect(page.getByText("No characters yet.")).toBeVisible();
  await page.getByRole("button", { name: "Add character" }).click();
  await page.getByLabel("Name").fill("Ines Duarte");
  await page.getByLabel("Role").fill("Lighthouse keeper");
  await page.getByLabel("Goals, motivation and fears").fill("To keep the lamp lit.");
  await page.getByRole("button", { name: "Add chapter" }).click();
  await page.getByRole("checkbox", { name: /The Harbour/ }).check();
  await page.getByRole("button", { name: "Done" }).click();
  const read = async () => (await api.call<Entry[]>("GET", `/api/entries?projectId=${id}&kind=character`))[0];
  await expect.poll(read).toMatchObject({
    title: "Ines Duarte", data: { role: "Lighthouse keeper", motivation: "To keep the lamp lit." }, nodeIds: [harbour.id],
  });
  // The panel that was open comes back with the page.
  await page.reload();
  await page.getByRole("button", { name: /Ines Duarte/ }).click();
  await expect(page.getByLabel("Role")).toHaveValue("Lighthouse keeper");
  await expect(page.getByRole("button", { name: "Remove The Harbour" })).toBeVisible();
  await page.getByRole("button", { name: "Delete character" }).click();
  await expect(page.getByRole("button", { name: /Ines Duarte/ })).toHaveCount(0);
  await undoIn(page, "Character deleted").click();
  await expect(page.getByRole("button", { name: /Ines Duarte/ })).toBeVisible();
});

test("a note is created, tagged, linked to a chapter, filtered and kept", async ({ page, api }) => {
  const { id } = await api.createBook("Notes");
  const harbour = await api.addNode(id, { title: "The Harbour" });
  await openBook(page, id);
  await openTool(page, "Notes");
  await page.getByLabel("New note").fill("Ask about the tide tables\nThey matter in the last part.");
  await page.getByRole("button", { name: "Add note" }).click();
  await page.getByRole("button", { name: /Ask about the tide tables/ }).click();
  await page.getByLabel("Tags").fill("research, sea");
  await page.getByRole("button", { name: "Add chapter" }).click();
  await page.getByRole("checkbox", { name: /The Harbour/ }).check();
  const read = async () => (await api.call<Entry[]>("GET", `/api/entries?projectId=${id}&kind=note`))[0];
  await expect.poll(read).toMatchObject({ title: "Ask about the tide tables", tags: ["research", "sea"], nodeIds: [harbour.id] });
  await page.reload();
  await expect(page.getByRole("button", { name: /Ask about the tide tables/ })).toBeVisible();
  await page.getByRole("switch", { name: "Only this chapter" }).click();
  await expect(page.getByText("No notes match.")).toBeVisible();
});

test("goals show progress as words are written", async ({ page, api }) => {
  const { id } = await api.createBook("Goals", { targetWords: 100 });
  await openBook(page, id);
  await openTool(page, "Goals");
  await page.getByLabel("Daily goal").fill("0");
  await page.getByLabel("Daily goal").blur();
  await expect(page.getByText("0 words written. 100 to go to reach 100.")).toBeVisible();
  await manuscript(page).focus();
  await page.keyboard.type("one two three four five");
  await expect(page.getByText("5 words written. 95 to go to reach 100.")).toBeVisible();
  const book = page.getByRole("region", { name: "This book" });
  await expect(book.getByText("5 words today.")).toBeVisible({ timeout: 20_000 });
  const all = page.getByRole("region", { name: "All books" });
  const today = Number(/^([\d,]+) words? today/.exec(await all.getByText(/ today\./).innerText())![1].replaceAll(",", ""));
  // The goal may be 100,000 at most, and the long books of the speed test count as today's words too.
  if (today + 10 <= 100_000) {
    await page.getByLabel("Daily goal").fill(String(today + 10));
    await expect(all.getByText(`${today.toLocaleString("en")} words today. 10 to go to reach your daily goal.`)).toBeVisible();
  } else test.info().annotations.push({ type: "not checked", description: `Words to go: ${today} were already written today.` });
  await page.getByLabel("Daily goal").fill("1");
  await expect(all.getByText("Daily goal reached.")).toBeVisible();
  await closeTool(page);
  await page.goto("/");
  await expect(page.getByText(/past your goal of 1\./)).toBeVisible();
});

test("a panel never opened before opens offline", async ({ page, context, api, allowed }) => {
  allowed.push(UNREACHABLE);
  const { id } = await api.createBook("Panels offline");
  await openBook(page, id);
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  for (const name of ["Search", "Checks", "Versions", "Characters", "Comments", "Notes", "Goals"]) {
    await openTool(page, name);
    await expect(page.getByText("This panel did not open."), name).toHaveCount(0);
    await closeTool(page);
  }
});
