import type { Locator, Page, Route } from "@playwright/test";
import sharp from "sharp";
import type { Entry } from "@/lib/types";
import { expect, SIGNED_OUT, test, type Api } from "./fixtures";
import { closeTab, closeTool, manuscript, openBook, openTool, undoIn, UNREACHABLE } from "./workspace";

const view = (page: Page) => page.locator("#view");
const box = (page: Page, name: string) => view(page).getByRole("textbox", { name, exact: true });
const button = (page: Page, name: string) => view(page).getByRole("button", { name, exact: true });
const title = (page: Page) => view(page).getByRole("heading", { level: 1 });
/** A second tab of the same browser starts with the panel that the first one left open. */
async function openAgain(page: Page, projectId: string, name: string) {
  await openBook(page, projectId);
  await expect(page.locator("#tools").getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
}
/** The rows of the list beside the page, as a person reads them: the first line of each. */
const names = (page: Page) =>
  page.locator("#tools [id^=entry-row-] [id^=entry-name-]").allInnerTexts();
const row = (page: Page, name: string | RegExp) => page.locator("#tools [id^=entry-row-]").filter({ hasText: name });
const entries = (api: Api, projectId: string, kind: Entry["kind"]) =>
  api.call<Entry[]>("GET", `/api/entries?projectId=${projectId}&kind=${kind}`);
const add = (api: Api, projectId: string, entry: Partial<Entry>) =>
  api.call<Entry>("POST", "/api/entries", { projectId, kind: "character", ...entry });

const picture = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#2b6950" } }).png().toBuffer();

const PROFILE = {
  "Age": ["age", "41"],
  "Role": ["role", "Lighthouse keeper"],
  "Physical appearance": ["appearance", "Tall, with salt in her hair.\n\nShe walks with a stick."],
  "Personality": ["personality", "Patient until she is not."],
  "Background": ["background", "Born on the rock."],
  "Relationships": ["relationships", "Tomas, her father."],
  "Goals, motivation and fears": ["motivation", "To keep the lamp lit."],
  "Strengths": ["strengths", "Patience."],
  "Weaknesses": ["weaknesses", "Pride."],
  "Development": ["development", "Learns to ask for help."],
} as const;

test("a whole character is written, read, linked, deleted and brought back", async ({ page, api }) => {
  const { id } = await api.createBook("Whole character");
  const harbour = await api.addNode(id, { title: "The Harbour" });
  await openBook(page, id);
  await openTool(page, "Characters");
  await page.getByRole("button", { name: "Add character" }).click();
  await expect(box(page, "Name")).toBeFocused();
  await page.keyboard.type("Ines Duarte");
  // Nothing was saved or pressed in between: the list follows the keys.
  expect(await names(page)).toEqual(["Ines Duarte"]);
  for (const [label, [, text]] of Object.entries(PROFILE)) await box(page, label).fill(text);
  await box(page, "Notes").fill("Based on the keeper at Vale.");
  await box(page, "Tags").fill("family, sea");
  await button(page, "Add chapter").click();
  await view(page).getByRole("searchbox", { name: "Search chapters" }).fill("harb");
  await view(page).getByRole("checkbox", { name: /The Harbour/ }).check();
  await button(page, "Close the list").click();
  await button(page, "Done").click();

  // Finished: every part under its own heading, in order, and nothing left to ask for.
  await expect(title(page)).toHaveText("Ines Duarte");
  expect(await view(page).getByRole("heading", { level: 2 }).allInnerTexts()).toEqual([
    "Basic information", "Physical appearance", "Personality", "Background", "Relationships", "Character development",
    "Additional details",
  ]);
  for (const [, text] of Object.values(PROFILE)) await expect(view(page)).toContainText(text.split("\n")[0]);
  await expect(view(page).getByText("Not written yet:")).toHaveCount(0);
  await expect(view(page).getByRole("textbox")).toHaveCount(0);
  await expect.poll(async () => (await entries(api, id, "character"))[0]).toMatchObject({
    title: "Ines Duarte", body: "Based on the keeper at Vale.", tags: ["family", "sea"], nodeIds: [harbour.id],
    data: Object.fromEntries(Object.values(PROFILE)),
  });

  // The role is there once, under its own name.
  await expect(view(page).getByText("Lighthouse keeper")).toHaveCount(1);
  // A linked chapter opens from here, and Back returns to the profile.
  await button(page, "The Harbour").click();
  await expect(page.getByRole("textbox", { name: /The Harbour/ })).toBeVisible();
  await expect(view(page)).toBeHidden();
  await page.goBack();
  await expect(title(page)).toHaveText("Ines Duarte");

  await button(page, "Edit").click();
  await button(page, "Delete character").click();
  await expect(manuscript(page)).toBeVisible();
  expect(await names(page)).toEqual([]);
  await undoIn(page, "Character deleted").click();
  await row(page, "Ines Duarte").click();
  await expect(view(page)).toContainText("Learns to ask for help.");
  await expect(view(page).getByRole("listitem")).toHaveText("The Harbour");
});

test("a portrait is added, changed and removed, and a file that is no picture is refused", async ({ page, api, allowed }) => {
  allowed.push(/Failed to load resource.* 400 /);
  const { id } = await api.createBook("Portraits");
  await add(api, id, { title: "Ines" });
  await openBook(page, id);
  await openTool(page, "Characters");
  await row(page, "Ines").click();
  await button(page, "Edit").click();
  const pictures = page.locator("#view img, #tools img");
  const pick = async (name: string, file: { name: string; mimeType: string; buffer: Buffer }) => {
    const chooser = page.waitForEvent("filechooser");
    await button(page, name).click();
    await (await chooser).setFiles(file);
  };
  await pick("Add portrait", { name: "a.png", mimeType: "image/png", buffer: Buffer.from("not a picture") });
  await expect(view(page).getByRole("alert")).toBeVisible();
  await expect(pictures).toHaveCount(0);
  await pick("Add portrait", { name: "a.png", mimeType: "image/png", buffer: await picture(40, 40) });
  // On the page and in the list.
  await expect(pictures).toHaveCount(2);
  await expect(view(page).getByRole("alert")).toHaveCount(0);
  const first = await pictures.first().getAttribute("src");
  await pick("Change portrait", { name: "b.png", mimeType: "image/png", buffer: await picture(60, 30) });
  await expect.poll(() => pictures.first().getAttribute("src")).not.toBe(first);
  expect(await pictures.first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await page.reload();
  await expect(pictures).toHaveCount(2);
  await button(page, "Edit").click();
  await button(page, "Remove portrait").click();
  await expect(button(page, "Add portrait")).toBeFocused();
  await expect(pictures).toHaveCount(0);
  await expect.poll(async () => (await entries(api, id, "character"))[0].data.portraitAssetId).toBeNull();
});

test("previous and next go through the characters, with the buttons and the keys, but not while typing", async ({ page, api }) => {
  const { id } = await api.createBook("Steps");
  for (const name of ["Cora", "Ana", "Bela"]) await add(api, id, { title: name });
  await openBook(page, id);
  await openTool(page, "Characters");
  await expect.poll(() => names(page)).toEqual(["Ana", "Bela", "Cora"]);
  await row(page, "Ana").click();
  await expect(title(page)).toBeFocused();
  await button(page, "Next character").click();
  await expect(title(page)).toHaveText("Bela");
  await expect(view(page).getByText("2 of 3")).toBeVisible();
  await expect(row(page, "Bela")).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("Alt+ArrowRight");
  await expect(title(page)).toHaveText("Cora");
  // The last one: nothing happens, and the focus stays.
  await page.keyboard.press("Alt+ArrowDown");
  await button(page, "Next character").click({ force: true });
  await expect(title(page)).toHaveText("Cora");
  await page.keyboard.press("Alt+ArrowUp");
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(title(page)).toHaveText("Ana");

  await button(page, "Edit").click();
  await box(page, "Name").focus();
  await page.keyboard.press("Alt+ArrowRight");
  await page.keyboard.press("Alt+ArrowDown");
  await expect(box(page, "Name")).toHaveValue("Ana");
  // A new name does not move the open character to another place while it is open.
  await box(page, "Name").fill("Zoe");
  expect(await names(page)).toEqual(["Zoe", "Bela", "Cora"]);
  await button(page, "Next character").click();
  // The next one opens to read, so that nothing is typed into it by accident.
  await expect(title(page)).toHaveText("Bela");
  await button(page, "Back to writing").click();
  await expect.poll(() => names(page)).toEqual(["Bela", "Cora", "Zoe"]);
});

test("characters are pinned and searched", async ({ page, api }) => {
  const { id } = await api.createBook("Find them");
  await add(api, id, { title: "Ana", data: { role: "Baker" } });
  await add(api, id, { title: "Bela", tags: ["sea"] });
  await add(api, id, { title: "Cora", body: "Knows the baker." });
  await openBook(page, id);
  await openTool(page, "Characters");
  const tools = page.locator("#tools");
  await tools.getByRole("button", { name: "Pin", exact: true }).nth(2).click();
  await expect.poll(() => names(page)).toEqual(["Cora", "Ana", "Bela"]);
  await expect(tools.getByRole("button", { name: "Pin", exact: true }).first()).toHaveAttribute("aria-pressed", "true");
  await tools.getByRole("searchbox", { name: "Search characters" }).fill("BAKER");
  expect(await names(page)).toEqual(["Cora", "Ana"]);
  await tools.getByRole("searchbox", { name: "Search characters" }).fill("nobody");
  await expect(tools.getByText("No characters match.")).toBeVisible();
  await tools.getByRole("searchbox", { name: "Search characters" }).fill("");
  await tools.getByLabel("Show tag").selectOption("sea");
  expect(await names(page)).toEqual(["Bela"]);
});

test("going back to the text returns to the same place, with the button, the browser and the keys", async ({ page, api }) => {
  const { id } = await api.createBook("Same place");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, Array.from({ length: 80 }, (_, at) => `Paragraph ${at + 1}. ${"The tide came in. ".repeat(12)}`));
  await add(api, id, { title: "Ines" });
  await openBook(page, id, chapter.id);
  await openTool(page, "Characters");
  const middle = manuscript(page).getByText(/^Paragraph 40\./);
  await middle.click();
  const top = () => middle.evaluate((element) => Math.round(element.getBoundingClientRect().top));
  await expect.poll(top).toBeLessThan(900);
  await page.waitForTimeout(400);
  const before = await top();
  for (const back of [() => button(page, "Back to writing").click(), () => page.goBack()]) {
    await row(page, "Ines").click();
    await expect(title(page)).toBeVisible();
    await back();
    await expect(middle).toBeInViewport();
    expect(Math.abs((await top()) - before)).toBeLessThan(4);
  }
  // The caret is where it was too.
  await manuscript(page).focus();
  await page.keyboard.type("Here: ");
  await expect(manuscript(page).getByText(/Here: /)).toContainText("Paragraph 40.");
});

test("notes are sorted, grouped and filtered by category, and say when they changed", async ({ page, api }) => {
  const { id } = await api.createBook("Sorted notes");
  await add(api, id, { kind: "note", title: "Tides", data: { category: "Research" }, tags: ["sea"] });
  await add(api, id, { kind: "note", title: "Boats", data: { category: "Research" } });
  await add(api, id, { kind: "note", title: "An ending" });
  await openBook(page, id);
  await openTool(page, "Notes");
  const tools = page.locator("#tools");
  await expect.poll(() => names(page)).toEqual(["An ending", "Boats", "Tides"]);
  await tools.getByLabel("Sort by").selectOption("Category");
  await expect(tools.getByRole("heading", { level: 3 })).toHaveText(["Research", "No category"]);
  await tools.getByLabel("Show category").selectOption("Research");
  expect(await names(page)).toEqual(["Boats", "Tides"]);
  await tools.getByLabel("Show tag").selectOption("sea");
  expect(await names(page)).toEqual(["Tides"]);
  await row(page, "Tides").click();
  await expect(view(page).getByText("Last modified")).toBeVisible();
  await button(page, "Edit").click();
  await view(page).getByRole("combobox", { name: "Category" }).fill("Science");
  await expect.poll(async () => (await entries(api, id, "note")).find((note) => note.title === "Tides")?.data.category).toBe("Science");
  // The category it was filtered by is gone from this note, so it leaves that list, and the page stays.
  await expect(box(page, "Title")).toHaveValue("Tides");
  await button(page, "Back to writing").click();
  await tools.getByLabel("Show tag").selectOption("All");
  expect(await names(page)).toEqual(["Boats"]);
  await tools.getByLabel("Show category").selectOption("All");
  await tools.getByLabel("Sort by").selectOption("Last modified");
  await expect.poll(() => names(page)).toEqual(["Tides", "An ending", "Boats"]);
});

// With paragraphs, as people write: Chrome itself needs a second for each key in one line of 150,000 emoji and Hindi letters.
for (const [what, sentence] of [["Latin", "The tide came in. "], ["Hindi and emoji", "समुद्र की लहरें 🌊 "]] as const) {
  const text = `${sentence.repeat(20)}\n\n`;
  test(`a note of 150,000 characters is kept whole: ${what}`, async ({ page, api }) => {
    const long = text.repeat(Math.ceil(150_000 / text.length)).slice(0, 150_000).trim();
    const { id } = await api.createBook("Long note");
    const { id: note } = await add(api, id, { kind: "note", title: "Long" });
    await openBook(page, id);
    await openTool(page, "Notes");
    await row(page, "Long").click();
    await button(page, "Add text").click();
    await expect(box(page, "Text")).toBeFocused();
    await box(page, "Text").fill(long);
    await page.keyboard.press("Meta+ArrowDown");
    const started = Date.now();
    await page.keyboard.type(" The end.");
    expect(Date.now() - started).toBeLessThan(3_000);
    const read = async () => (await entries(api, id, "note")).find((entry) => entry.id === note)?.body;
    await expect.poll(async () => (await read()) === `${long} The end.`).toBe(true);
    await expect(view(page).getByText("Saved automatically").filter({ visible: true }).first()).toBeVisible();
    await page.reload();
    await expect(view(page)).toContainText("The end.");
  });
}

test("the same note in two windows keeps both texts", async ({ page, context, api }) => {
  const { id } = await api.createBook("Two windows");
  await add(api, id, { kind: "note", title: "Shared", body: "As it was." });
  const other = await context.newPage();
  await openBook(page, id);
  await openTool(page, "Notes");
  await openAgain(other, id, "Notes");
  for (const each of [page, other]) {
    await row(each, "Shared").click();
    await button(each, "Edit").click();
  }
  await box(page, "Text").fill("From the first window.");
  await expect.poll(async () => (await entries(api, id, "note"))[0].body).toBe("From the first window.");
  await box(other, "Text").fill("From the second window.");
  await expect.poll(async () => (await entries(api, id, "note")).map(({ body }) => body).sort()).toEqual([
    "From the first window.", "From the second window.",
  ]);
  await expect(other.getByText("This note was also changed somewhere else. Both copies are kept.")).toBeVisible();
  await expect.poll(() => names(other)).toHaveLength(2);
  expect((await names(other)).sort()).toEqual(["Shared", "Shared (other copy)"]);
  // Going on in the second window does not make a copy for every save.
  await box(other, "Text").fill("From the second window, and more.");
  await expect.poll(async () => (await entries(api, id, "note")).map(({ body }) => body).sort()).toEqual([
    "From the first window.", "From the second window, and more.",
  ]);
});

test("text left in a closed tab and text typed in another one both survive", async ({ page, context, api, allowed }) => {
  allowed.push(UNREACHABLE);
  const { id } = await api.createBook("Two tabs");
  for (const [at, connected] of [true, false].entries()) {
    const name = connected ? "Online" : "Offline";
    await add(api, id, { kind: "note", title: name, body: "As it was." });
    const bodies = async () =>
      (await entries(api, id, "note")).filter((entry) => entry.title.startsWith(name)).map(({ body }) => body).sort();
    const first = await context.newPage();
    const second = await context.newPage();
    for (const tab of [first, second]) {
      await openBook(tab, id);
      if (!(await tab.locator("#tools").isVisible())) await openTool(tab, "Notes");
      await row(tab, name).click();
      await button(tab, "Edit").click();
    }
    if (!connected) await context.setOffline(true);
    await box(first, "Text").fill(`First tab ${at}.`);
    // At once when online, so before it was sent. Without a connection, after a failed try.
    if (!connected) await expect(view(first).getByText("Save failed").filter({ visible: true }).first()).toBeVisible();
    await closeTab(first);
    await context.setOffline(false);
    await box(second, "Text").fill(`Second tab ${at}.`);
    await expect.poll(async () => (await bodies()).includes(`Second tab ${at}.`)).toBe(true);
    await closeTab(second);
    await openBook(page, id);
    if (!(await page.locator("#tools").isVisible())) await openTool(page, "Notes");
    await row(page, name).first().click();
    await expect.poll(bodies).toEqual([`First tab ${at}.`, `Second tab ${at}.`]);
  }
});

test("a thought left in the New note box of a closed tab joins the next one", async ({ page, context, api }) => {
  const { id } = await api.createBook("New note box");
  await openBook(page, id);
  await openTool(page, "Notes");
  const thought = (tab: Page) => tab.getByLabel("New note");
  const closing = await context.newPage();
  await openAgain(closing, id, "Notes");
  const live = await context.newPage();
  await openAgain(live, id, "Notes");
  await thought(live).fill("Still being typed.");
  await thought(closing).fill("Left behind.");
  await closeTab(closing);
  await page.reload();
  // The open tab keeps its own words, and the closed one's come here.
  await expect(thought(page)).toHaveValue("Left behind.");
  await expect(thought(live)).toHaveValue("Still being typed.");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(thought(page)).toHaveValue("");
  await live.getByRole("button", { name: "Add note" }).click();
  await expect.poll(async () => (await entries(api, id, "note")).map(({ title }) => title).sort()).toEqual(["Left behind.", "Still being typed."]);
});

test("text a live tab has not sent yet is left to that tab", async ({ page, context, api, allowed }) => {
  allowed.push(UNREACHABLE);
  const { id } = await api.createBook("Live tab");
  await add(api, id, { kind: "note", title: "Shared", body: "As it was." });
  await openBook(page, id);
  await openTool(page, "Notes");
  await row(page, "Shared").click();
  await button(page, "Edit").click();
  await page.route("**/api/entries/*", (route) => route.abort());
  await box(page, "Text").fill("Only in the first tab.");
  await expect(view(page).getByText("Save failed").filter({ visible: true }).first()).toBeVisible();

  const other = await context.newPage();
  await openAgain(other, id, "Notes");
  await row(other, "Shared").click();
  await expect(view(other)).toContainText("As it was.");
  await other.waitForTimeout(1_500);
  expect((await entries(api, id, "note")).map(({ body }) => body)).toEqual(["As it was."]);
  await page.unroute("**/api/entries/*");
  await expect.poll(async () => (await entries(api, id, "note")).map(({ body }) => body), { timeout: 35_000 }).toEqual(["Only in the first tab."]);
});

test("a tab closed in the middle of a sentence loses nothing", async ({ page, context, api, allowed }) => {
  allowed.push(UNREACHABLE);
  const { id } = await api.createBook("Closed early");
  await add(api, id, { kind: "note", title: "Thought" });
  await openBook(page, id);
  await openTool(page, "Notes");
  await row(page, "Thought").click();
  await button(page, "Add text").click();
  await page.keyboard.type("She turned the key and");
  await closeTab(page);
  const again = await context.newPage();
  await openAgain(again, id, "Notes");
  await row(again, "Thought").click();
  await expect(view(again)).toContainText("She turned the key and");
  await expect.poll(async () => (await entries(api, id, "note"))[0].body).toBe("She turned the key and");

  // The same with no connection: the list marks it, and opening it sends it.
  await button(again, "Edit").click();
  await context.setOffline(true);
  await box(again, "Text").fill("She turned the key and waited.");
  await expect(view(again).getByText("Save failed").filter({ visible: true }).first()).toBeVisible();
  await closeTab(again);
  await context.setOffline(false);
  const third = await context.newPage();
  await openAgain(third, id, "Notes");
  await row(third, "Thought").click();
  await expect(view(third)).toContainText("She turned the key and waited.");
  await expect.poll(async () => (await entries(api, id, "note"))[0].body).toBe("She turned the key and waited.");
});

/* ---- Forms ---- */

/** The field has the focus, is marked wrong, and its message is the one a screen reader gets with it. */
async function expectWrong(page: Page, field: Locator, message: string | RegExp) {
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toHaveAccessibleDescription(message);
  await expect(page.getByRole("alert").filter({ hasText: message })).toBeVisible();
}

test("a field with too much text says so, keeps the text, and does not hold up the others", async ({ page, api }) => {
  const { id } = await api.createBook("Too long");
  await add(api, id, { title: "Ines" });
  await openBook(page, id);
  await openTool(page, "Characters");
  await row(page, "Ines").click();
  await button(page, "Edit").click();
  const name = "I".repeat(301);
  await box(page, "Name").fill(name);
  await box(page, "Role").fill("Keeper");
  await expectWrong(page, box(page, "Name"), "Name can hold 300 characters. Shorten it to save it.");
  await expect.poll(async () => (await entries(api, id, "character"))[0]).toMatchObject({ title: "Ines", data: { role: "Keeper" } });
  await expect(view(page).getByText("Save failed").filter({ visible: true }).first()).toBeVisible();
  // Trying again cannot help, so it is not offered.
  await expect(button(page, "Retry")).toHaveCount(0);
  await expect(box(page, "Name")).toHaveValue(name);
  // Kept over a reload too.
  await page.reload();
  await button(page, "Edit").click();
  await expect(box(page, "Name")).toHaveValue(name);
  await box(page, "Name").fill("Ines Duarte");
  await expect(view(page).getByRole("alert")).toHaveCount(0);
  await expect.poll(async () => (await entries(api, id, "character"))[0].title).toBe("Ines Duarte");
  await box(page, "Tags").fill(Array.from({ length: 31 }, (_, at) => `tag ${at}`).join(", "));
  await expectWrong(page, box(page, "Tags"), /^There is room for 30 tags\. Remove some to save them\./);
});

test("a save the server refuses keeps the words and can be tried again", async ({ page, api, allowed }) => {
  allowed.push(/Failed to load resource.* 500 /);
  const { id } = await api.createBook("Refused");
  await openBook(page, id);
  await openTool(page, "Notes");
  const fail = (route: Route) =>
    route.fulfill({ status: 500, json: { error: { code: "server", message: "Something went wrong on the server." } } });
  await page.route("**/api/entries", fail);
  await page.getByLabel("New note").fill("A thought.");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Something went wrong on the server." })).toBeVisible();
  await expect(page.getByLabel("New note")).toHaveValue("A thought.");
  await page.unroute("**/api/entries");
  await page.getByRole("button", { name: "Add note" }).click();
  await row(page, "A thought.").click();
  await button(page, "Edit").click();
  await page.route("**/api/entries/*", fail);
  await box(page, "Text").fill("A better thought.");
  await expect(button(page, "Retry")).toBeVisible();
  await expect(view(page).locator("[data-reason]")).toHaveText("Something went wrong on the server.");
  await page.unroute("**/api/entries/*");
  await button(page, "Retry").click();
  await expect(view(page).getByText("Saved manually").filter({ visible: true }).first()).toBeVisible();
  // Two statuses are on the screen. This one says whose it is.
  await expect(view(page).getByText("A thought.", { exact: true }).filter({ visible: true }).first()).toBeInViewport();
  expect((await entries(api, id, "note"))[0].body).toBe("A better thought.");
});

test("a whole profile is filled in with the keyboard alone", async ({ page, api }) => {
  const { id } = await api.createBook("Keys only");
  const [chapter] = await api.tree(id);
  await openBook(page, id);
  await openTool(page, "Characters");
  await page.getByRole("button", { name: "Add character" }).focus();
  await page.keyboard.press("Enter");
  await expect(box(page, "Name")).toBeFocused();
  const order = ["Name", ...Object.keys(PROFILE), "Notes", "Tags"];
  for (const [at, label] of order.entries()) {
    if (at > 0) await page.keyboard.press("Tab");
    await expect(box(page, label)).toBeFocused();
    await page.keyboard.type(`${label} text`);
  }
  // The tags in use come after their field.
  await page.keyboard.press("Tab");
  await expect(view(page).getByRole("button", { name: "Tags text", pressed: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button(page, "Add chapter")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await page.keyboard.press("Meta+s");
  await expect(view(page).getByText("Saved manually").filter({ visible: true }).first()).toBeVisible();
  expect((await entries(api, id, "character"))[0]).toMatchObject({
    title: "Name text", body: "Notes text", tags: ["Tags text"], nodeIds: [chapter.id], data: { role: "Role text", development: "Development text" },
  });
});

test("forms that are sent with something missing move to it and keep what was typed", async ({ page, api, openBrowser, allowed }) => {
  allowed.push(/Failed to load resource.* 40\d /);
  await api.startFresh();
  await page.goto("/settings");
  await page.getByRole("button", { name: "Add a passkey" }).click();
  const passkey = page.getByLabel("Passkey name");
  await passkey.fill("");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await passkey.press("Enter");
  await expectWrong(page, passkey, /^Give the passkey a name/);
  await passkey.fill("Phone");
  await expect(passkey).not.toHaveAttribute("aria-invalid");
  // Put right, it is marked as such. A field that never had a problem is not.
  await expect(passkey).toHaveAccessibleDescription(/Looks right/);
  await passkey.fill("");
  await expect(passkey).not.toHaveAccessibleDescription(/Looks right/);
  await page.getByRole("button", { name: "Cancel" }).click();
  // It starts clean when it is opened again.
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await expect(passkey).not.toHaveAttribute("aria-invalid");

  const out = await (await openBrowser({ storageState: SIGNED_OUT })).newPage();
  await out.goto("/recover");
  const code = out.getByLabel("Recovery code");
  // Only looked at, so there is nothing to say yet.
  await code.focus();
  await out.keyboard.press("Tab");
  await expect(code).not.toHaveAttribute("aria-invalid");
  await expect(code).toHaveAttribute("aria-required", "true");
  await out.getByRole("button", { name: "Sign in" }).click();
  await expect(code).toBeFocused();
  await expectWrong(out, code, /^Enter one of your recovery codes\./);
  await code.fill("abcd-efgh-ijkl-mnop");
  await expect(code).not.toHaveAttribute("aria-invalid");
  await out.getByRole("button", { name: "Sign in" }).click();
  await expect(code).toBeFocused();
  await expectWrong(out, code, /^That code did not work\./);
  await expect(code).toHaveValue("abcd-efgh-ijkl-mnop");
});

const TOUCH = [[320, 640], [375, 812], [768, 1024], [844, 390], [1024, 768]] as const;

test("characters, notes and settings fit and can be touched on every size", async ({ api, openBrowser }) => {
  const { id } = await api.createBook("Every size");
  const harbour = await api.addNode(id, { title: "The Harbour" });
  const texts = Object.fromEntries(Object.values(PROFILE));
  await add(api, id, { title: "Maria Alejandra Duarte de la Fuente", tags: ["sea"], nodeIds: [harbour.id], data: texts });
  await add(api, id, { title: "Ana" });
  /** Controls that are too small to touch, or whose text makes an iPhone zoom in. */
  const wrong = (page: Page) =>
    page.evaluate(() => {
      const found: string[] = [];
      if (document.documentElement.scrollWidth > innerWidth) found.push("the page scrolls sideways");
      const scope = document.querySelector("dialog[open]") ?? document.querySelector("#view") ?? document.body;
      for (const control of scope.querySelectorAll<HTMLElement>("button, input, select, textarea, summary, nav a")) {
        const own = control.getBoundingClientRect();
        if (own.width < 2 || own.height < 2 || !control.checkVisibility()) continue;
        const label = (control as HTMLInputElement).labels?.[0]?.getBoundingClientRect();
        const name = control.getAttribute("aria-label") ?? (control.id || control.textContent);
        const type = (control as HTMLInputElement).type;
        // A slider's height is its touch area. A box or dot is pressed through its label.
        const height = Math.max(own.height, type === "checkbox" || type === "radio" ? (label?.height ?? 0) : 0);
        const width = Math.max(own.width, label?.width ?? 0);
        if (height < 43.5 || width < 43.5) found.push(`${name}: ${Math.round(width)} by ${Math.round(height)}`);
        if (control.matches("input:not([type=checkbox], [type=radio], [type=range]), select, textarea") && parseFloat(getComputedStyle(control).fontSize) < 16) {
          found.push(`${name}: small text`);
        }
      }
      return found;
    });
  for (const [width, height] of TOUCH) {
    const at = `${width} by ${height}`;
    const page = await (await openBrowser({ viewport: { width, height }, hasTouch: true, isMobile: true })).newPage();
    await openBook(page, id);
    for (const tool of ["Notes", "Characters"]) {
      await openTool(page, tool);
      expect(await wrong(page), `${tool}, ${at}`).toEqual([]);
      if (tool === "Notes") await closeTool(page);
    }
    await page.locator("[id^=entry-row-]").filter({ hasText: "Maria" }).click();
    await expect(title(page)).toBeVisible();
    expect(await wrong(page), `read, ${at}`).toEqual([]);
    // No word of a name is broken in two.
    const lines = await title(page).evaluate((heading) => {
      const range = document.createRange();
      const text = heading.firstChild!;
      return (text.textContent ?? "").split(" ").map((word, index, all) => {
        const start = all.slice(0, index).join(" ").length + (index ? 1 : 0);
        range.setStart(text, start);
        range.setEnd(text, start + word.length);
        return range.getClientRects().length;
      });
    });
    expect(Math.max(...lines), `name, ${at}`).toBe(1);
    await button(page, "Edit").click();
    await button(page, "Add chapter").click();
    expect(await wrong(page), `edit, ${at}`).toEqual([]);
    // The bar stays small enough to leave room for the words.
    const bar = await button(page, "Done").evaluate((done) => done.parentElement!.getBoundingClientRect().height);
    expect(bar, `bar, ${at}`).toBeLessThan(100);
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    expect(await wrong(page), `settings, ${at}`).toEqual([]);
  }
});
