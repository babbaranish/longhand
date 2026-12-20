import type { Entry } from "@/lib/types";
import { expect, test } from "./fixtures";
import { closeTool, openBook, openTool, undoIn, UNREACHABLE } from "./workspace";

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
  // The profile and the panel that were open come back with the page.
  await page.reload();
  const profile = page.getByRole("region", { name: "Character", exact: true });
  await expect(profile.getByRole("heading", { name: "Ines Duarte" })).toBeVisible();
  await expect(profile.getByRole("listitem")).toHaveText("The Harbour");
  await profile.getByRole("button", { name: "Edit", exact: true }).click();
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
  // What is missing is named, and leads to its field.
  await page.getByRole("button", { name: "Add tags" }).click();
  await expect(page.getByRole("textbox", { name: "Tags" })).toBeFocused();
  await page.getByRole("textbox", { name: "Tags" }).fill("research, sea");
  await page.getByRole("button", { name: "Add chapter" }).click();
  await page.getByRole("checkbox", { name: /The Harbour/ }).check();
  const read = async () => (await api.call<Entry[]>("GET", `/api/entries?projectId=${id}&kind=note`))[0];
  await expect.poll(read).toMatchObject({ title: "Ask about the tide tables", tags: ["research", "sea"], nodeIds: [harbour.id] });
  await page.reload();
  await expect(page.getByRole("button", { name: /Ask about the tide tables/ })).toBeVisible();
  await page.getByRole("switch", { name: "Only this chapter" }).click();
  await expect(page.getByText("No notes match.")).toBeVisible();
});

// Goals are tested in 19-outline-goals.spec.ts.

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
