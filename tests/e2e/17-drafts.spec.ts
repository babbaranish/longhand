import type { Page } from "@playwright/test";
import type { Draft, TreeNode } from "@/lib/types";
import { docxText, download } from "./files";
import { expect, test, type Api } from "./fixtures";
import { expectSaved, manuscript, openBook, openTool, row, savedStatus, toEnd, undoIn, UNREACHABLE } from "./workspace";

const drafts = (api: Api, nodeId: string) => api.call<Draft[]>("GET", `/api/nodes/${nodeId}/drafts`);
const addDraft = (api: Api, nodeId: string, name: string, copyOf?: string) =>
  api.call<Draft>("POST", `/api/nodes/${nodeId}/drafts`, { name, copyOf });
const list = (page: Page) => page.getByRole("list", { name: "Drafts", exact: true });
const inList = (page: Page, name: string) =>
  list(page).getByRole("listitem").filter({ has: page.getByRole("button", { name: `Actions for ${name}`, exact: true }) });
/** The row's own button, which opens the draft. */
const openRow = (page: Page, name: string) => inList(page, name).getByRole("button").first();

async function act(page: Page, name: string, action: string) {
  await inList(page, name).getByRole("button", { name: `Actions for ${name}`, exact: true }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).filter({ visible: true }).click();
}

async function book(api: Api, title: string, names: string[] = [], text = ["The lamp was lit."]) {
  const { id } = await api.createBook(title);
  const [chapter] = await api.tree(id);
  if (text.length) await api.write(chapter.id, text);
  const ids = [chapter.id];
  for (const name of names) ids.push((await addDraft(api, chapter.id, name)).id);
  return { id, chapter: chapter.id, ids };
}

test("a draft can be started blank, copied, renamed, deleted and brought back", async ({ page, api }) => {
  const { id, chapter } = await book(api, "Drafts");
  await openBook(page, id);
  await openTool(page, "Drafts");
  await expect(list(page).getByRole("listitem")).toHaveCount(1);

  await page.getByRole("button", { name: "New blank draft" }).click();
  await expect(manuscript(page)).toHaveText("");
  await expect(page.getByText("Not the primary draft")).toBeVisible();
  await page.keyboard.type("A second beginning.");
  const second = (await drafts(api, chapter))[1];
  expect(second).toMatchObject({ name: "Draft 2", isPrimary: false });
  await expectSaved(page, api, second.id, "A second beginning.");
  expect(await api.text(chapter)).toBe("The lamp was lit.");

  // The copy has the letters typed just before it was asked for.
  await page.keyboard.type(" And more.");
  await act(page, "Draft 2", "Duplicate");
  await expect(inList(page, "Draft 2 copy")).toContainText("Open now");
  await expect(page.getByText("You are now in Draft 2 copy")).toBeVisible();
  await expect.poll(async () => (await drafts(api, chapter)).length).toBe(3);
  const copy = (await drafts(api, chapter))[2];
  expect(await api.text(copy.id)).toBe("A second beginning. And more.");
  // What is typed next is for the copy.
  await expect(manuscript(page)).toBeFocused();
  await toEnd(page);
  await page.keyboard.type(" In the copy.");
  await expect.poll(() => api.text(copy.id)).toBe("A second beginning. And more. In the copy.");
  expect(await api.text(second.id)).toBe("A second beginning. And more.");

  await act(page, "Draft 2 copy", "Rename");
  await page.getByLabel("Name of Draft 2 copy").fill("  Ines tells it  ");
  await page.keyboard.press("Enter");
  await expect(openRow(page, "Ines tells it")).toBeFocused();
  await expect.poll(async () => (await drafts(api, chapter))[2].name).toBe("Ines tells it");
  await act(page, "Ines tells it", "Rename");
  await page.keyboard.type("Not this");
  await page.keyboard.press("Escape");
  await expect(inList(page, "Ines tells it")).toBeVisible();

  // The primary one can't be deleted, here or past the screen.
  await inList(page, "First draft").getByRole("button", { name: "Actions for First draft" }).click();
  await expect(page.getByRole("menuitem", { name: "Rename" }).filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Delete" }).filter({ visible: true })).toHaveCount(0);
  await page.waitForTimeout(200);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem").filter({ visible: true })).toHaveCount(0);
  await expect(api.call("PATCH", `/api/documents/${chapter}`, { deleted: true })).rejects.toThrow("gave 400");

  // Deleting the open one goes to the primary one, and undo has its last letters.
  await openRow(page, "Ines tells it").click();
  await expect(manuscript(page)).toHaveText("A second beginning. And more. In the copy.");
  await toEnd(page);
  await page.keyboard.type(" Last words.");
  await act(page, "Ines tells it", "Delete");
  await page.getByRole("button", { name: "Delete draft" }).click();
  await expect(inList(page, "Ines tells it")).toHaveCount(0);
  await expect(manuscript(page)).toHaveText("The lamp was lit.");
  await undoIn(page, "Deleted “Ines tells it”").click();
  await openRow(page, "Ines tells it").click();
  await expect(manuscript(page)).toHaveText("A second beginning. And more. In the copy. Last words.");
  await expectSaved(page, api, copy.id, "A second beginning. And more. In the copy. Last words.");
});

/** Keeps new drafts on their way to the server until they are let go. */
async function slowDrafts(page: Page) {
  let asked = () => {};
  let release = () => {};
  const isAsked = new Promise<void>((resolve) => { asked = resolve; });
  const isReleased = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/nodes/*/drafts", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    asked();
    await isReleased;
    await route.continue();
  });
  return { isAsked, release };
}

for (const [how, name, start] of [
  ["copy", "Duplicated as “First draft copy”", (page: Page) => act(page, "First draft", "Duplicate")],
  ["blank draft", "Added “Draft 2”", (page: Page) => page.getByRole("button", { name: "New blank draft" }).click()],
] as const) {
  test(`a ${how} that takes long does not take the writer out of a sentence`, async ({ page, api }) => {
    const { id, chapter } = await book(api, "Slow line");
    await openBook(page, id);
    await openTool(page, "Drafts");
    const slow = await slowDrafts(page);
    await start(page);
    await slow.isAsked;
    await toEnd(page);
    await page.keyboard.type(" It went");
    slow.release();
    const message = page.locator("[data-toast-id]").filter({ hasText: name });
    await expect(message).toBeVisible();
    await page.keyboard.type(" on burning.");
    await expect(manuscript(page)).toHaveText("The lamp was lit. It went on burning.");
    await expect.poll(() => api.text(chapter)).toBe("The lamp was lit. It went on burning.");
    await expect(page).not.toHaveURL(/draft=/);
    await message.getByRole("button", { name: "Open" }).click();
    await expect(page).toHaveURL(/draft=/);
  });

  test(`a ${how} that takes long does not pull the writer back from another chapter`, async ({ page, api }) => {
    const { id, chapter } = await book(api, "Moved on");
    const second = await api.addNode(id, { title: "Second" });
    await openBook(page, id, chapter);
    await openTool(page, "Drafts");
    const slow = await slowDrafts(page);
    await start(page);
    await slow.isAsked;
    await row(page, /Second, /).click();
    await expect(page).toHaveURL(new RegExp(second.id));
    slow.release();
    const message = page.locator("[data-toast-id]").filter({ hasText: name });
    await expect(message).toBeVisible();
    await expect(manuscript(page)).toBeFocused();
    await page.keyboard.type("Here.");
    await expect.poll(() => api.text(second.id)).toBe("Here.");
    const made = (await drafts(api, chapter))[1];
    expect(await api.text(made.id)).not.toContain("Here.");
    // The message still leads to it, in its own chapter.
    await message.getByRole("button", { name: "Open" }).click();
    await expect(page).toHaveURL(new RegExp(`node=${chapter}.*draft=${made.id}`));
  });
}

test("typing while switching drafts never puts a letter in the other one", async ({ page, api }) => {
  test.setTimeout(180_000);
  const { id, ids } = await book(api, "Switching", ["Beta", "Gamma"], []);
  const names = ["First draft", "Beta", "Gamma"];
  /** First, Beta, first, Gamma, and so on. */
  const turn = (round: number) => (round % 2 ? 1 + ((round >> 1) % 2) : 0);
  const held = () => Promise.all(ids.map(async (draft) => (await api.text(draft)).length));
  await openBook(page, id);
  await openTool(page, "Drafts");
  await manuscript(page).focus();

  let before = await held();
  for (let round = 0; round < 24; round++) {
    const [at, next] = [turn(round), turn(round + 1)];
    const word = String(round % 10).repeat(9);
    const overlapping = round % 3 === 2;
    const typing = page.keyboard.type(word, overlapping ? { delay: 20 } : undefined);
    await (overlapping ? page.waitForTimeout(90) : typing);
    await openRow(page, names[next]).click();
    await typing;
    await expect(page).toHaveURL(next ? new RegExp(`draft=${ids[next]}`) : /^(?!.*draft=)/);
    // The writer goes on as soon as the cursor is there.
    await expect(manuscript(page)).toBeFocused();

    const shown = (await manuscript(page).textContent())!.length;
    await expect.poll(async () => (await held())[next]).toBe(shown);
    if (!overlapping) await expect.poll(async () => (await held())[at]).toBe(before[at] + 9);
    // The draft that was left is saved a moment later.
    else await expect.poll(async () => (await held())[at]).toBeGreaterThanOrEqual(before[at] + 3);
    const now = await held();
    const gained = now.map((length, i) => length - before[i]);
    const where = `round ${round}, ${names[at]} to ${names[next]}, gained ${gained}`;
    expect(gained[3 - at - next], where).toBe(0);
    if (overlapping) {
      // Keys pressed after the click go where the cursor is by then. Those before it stay.
      expect(gained[at], where).toBeGreaterThanOrEqual(3);
      expect(gained[at] + gained[next], where).toBeLessThanOrEqual(9);
    } else expect(gained[next], where).toBe(0);
    before = now;
  }
});

test("the primary draft is the one that counts for the list, the book, goals, search and exports", async ({ page, api }) => {
  const { id, chapter, ids } = await book(api, "Primary", ["Longer"], ["Four words about albatross."]);
  await api.write(ids[1], ["Seven words here all about the pelican."]);
  await api.call("POST", "/api/goals", { projectId: id, kind: "book", targetWords: 100 });
  await openBook(page, id);
  await expect(page.getByRole("banner").getByText("4 in the book")).toBeVisible();

  await openTool(page, "Drafts");
  await openRow(page, "Longer").click();
  await expect(manuscript(page)).toHaveText("Seven words here all about the pelican.");
  await expect(page.getByRole("banner").getByText("4 in the book")).toBeVisible();
  await expect(page.getByRole("banner").getByText(/^7 words/)).toBeVisible();
  await expect(row(page, /^Chapter 1/)).toContainText("4");
  await toEnd(page);
  await page.keyboard.type(" Two more.");
  await expect(page.getByRole("banner").getByText("4 in the book")).toBeVisible();

  await act(page, "Longer", "Make primary");
  await page.getByRole("button", { name: "Make primary", exact: true }).filter({ visible: true }).click();
  await expect(page.getByRole("banner").getByText("9 in the book")).toBeVisible();
  await expect(row(page, /^Chapter 1/)).toContainText("9");
  await expect(page.getByText("Primary draft", { exact: true })).toBeVisible();
  await expect(list(page).getByRole("listitem").first()).toContainText("Longer");
  await expect(inList(page, "Longer")).toContainText("Primary");
  await expect(inList(page, "First draft")).not.toContainText("Primary");
  await expect(page).not.toHaveURL(/draft=/);
  await expect.poll(async () => (await api.tree(id))[0])
    .toMatchObject({ wordCount: 9, documentId: ids[1] } satisfies Partial<TreeNode>);

  await openTool(page, "Goals");
  await expect(page.locator("#tools").getByText(/\b9 of 100\b/).first()).toBeVisible();

  await openTool(page, "Search");
  await page.getByRole("tab", { name: "Whole book" }).or(page.getByRole("button", { name: "Whole book" })).click();
  await page.getByLabel("Find", { exact: true }).fill("pelican");
  await expect(page.locator("#tools mark")).toHaveText(["pelican"]);
  await page.getByLabel("Find", { exact: true }).fill("albatross");
  await expect(page.locator("#tools mark")).toHaveCount(0);
  await expect(page.locator("#tools")).toContainText("Nothing found for \"albatross\"");

  await page.goto(`/projects/${id}/details`);
  const word = docxText((await download(page, "Word document")).path);
  expect(word).toContain("pelican. Two more.");
  expect(word).not.toContain("albatross");
  expect(await api.text(chapter)).toBe("Four words about albatross.");
});

/** Every set of numbers the screen draws while `act` runs, one per frame. */
async function frames(page: Page, act: () => Promise<void>) {
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen, watching: true });
    const look = () => {
      const text = document.querySelector("#page .manuscript")?.textContent ?? null;
      const bar = [...document.querySelectorAll("header p")].find((p) => p.textContent?.includes("in the book"))?.textContent ?? "";
      const now = JSON.stringify([text?.slice(0, 12) ?? null, bar]);
      if (seen.at(-1) !== now) seen.push(now);
      if ((window as unknown as { watching: boolean }).watching) requestAnimationFrame(look);
    };
    look();
  });
  await act();
  await page.waitForTimeout(1_500);
  const seen = await page.evaluate(() => {
    const at = window as unknown as { watching: boolean; seen: string[] };
    at.watching = false;
    return at.seen;
  });
  return seen.map((one) => JSON.parse(one) as [text: string | null, bar: string]);
}

test("the numbers belong to the text on the page in every frame of a switch", async ({ page, api }) => {
  const { id, ids } = await book(api, "Numbers", ["Other"], ["First has exactly five words"]);
  await api.write(ids[1], ["Other has", "three paragraphs", "and nine words in all"]);
  await openBook(page, id);
  await expect(page.getByRole("banner")).toContainText("5 words");
  await openTool(page, "Drafts");
  await expect(openRow(page, "Other")).toBeVisible();
  const there = await frames(page, () => openRow(page, "Other").click());
  const back = await frames(page, () => openRow(page, "First draft").click());
  test.info().annotations.push({ type: "frames", description: JSON.stringify([there, back]) });
  for (const [text, bar] of [...there, ...back]) {
    expect(bar).toMatch(/\b5 (words )?in the book$/);
    if (text?.startsWith("First has")) expect(bar).toMatch(/^5 words, 28 characters, 1 paragraph,/);
    if (text?.startsWith("Other has")) expect(bar).toMatch(/^9 words, 46 characters, 3 paragraphs,/);
  }
});

test("ten drafts fit on the screen, and each opens with its own text", async ({ page, api }) => {
  const { id, ids, chapter } = await book(api, "Ten", Array.from({ length: 9 }, (_, i) => `Draft ${i + 2}`));
  for (const [i, draft] of ids.entries()) if (i) await api.write(draft, [`This is take ${i + 1}.`]);
  await openBook(page, id);
  await openTool(page, "Drafts");
  await expect(list(page).getByRole("listitem")).toHaveCount(10);
  await page.screenshot({ path: test.info().outputPath("ten-drafts.png") });
  for (let i = 9; i > 0; i--) {
    await openRow(page, `Draft ${i + 1}`).click();
    await expect(manuscript(page)).toHaveText(`This is take ${i + 1}.`);
    await expect(inList(page, `Draft ${i + 1}`)).toContainText("Open now");
  }
  // From above the page too.
  await page.getByRole("button", { name: "Draft: Draft 2. Choose another draft" }).click();
  await page.screenshot({ path: test.info().outputPath("ten-in-menu.png") });
  await page.getByRole("menuitem", { name: "Draft 10", exact: true }).click();
  await expect(manuscript(page)).toHaveText("This is take 10.");
  expect(await drafts(api, chapter)).toHaveLength(10);
});

test("reloading, Back and Forward keep the open draft", async ({ page, api, allowed }) => {
  const { id, ids } = await book(api, "Address", ["Other"]);
  await api.write(ids[1], ["Another take."]);
  await openBook(page, id);
  await openTool(page, "Drafts");
  await openRow(page, "Other").click();
  await expect(manuscript(page)).toHaveText("Another take.");
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("Now. ");
  await page.reload();
  await expect(manuscript(page)).toContainText("Now.");
  await expect(manuscript(page)).toContainText("Another take.");
  await page.goBack();
  await expect(manuscript(page)).toHaveText("The lamp was lit.");
  await page.goForward();
  await expect(manuscript(page)).toContainText("Another take.");
  expect(await api.text(ids[0])).toBe("The lamp was lit.");

  // An address with a draft that never was.
  allowed.push(/404 \(Not Found\).*\/sync/);
  await page.goto(`/projects/${id}?node=${ids[0]}&draft=${crypto.randomUUID()}`);
  await expect(manuscript(page)).toHaveText("The lamp was lit.");
  await expect(page.getByText("That draft is not here any more")).toBeVisible();
});

test("two windows on different drafts of a chapter stay apart, and hear of each other's changes", async ({ page, context, api }) => {
  const { id, ids, chapter } = await book(api, "Two windows", ["Other"], ["One."]);
  const other = await context.newPage();
  await openBook(page, id);
  await other.goto(`/projects/${id}?node=${chapter}&draft=${ids[1]}`);
  await expect(manuscript(other)).toBeVisible();
  for (let i = 0; i < 4; i++) {
    await toEnd(page);
    await page.keyboard.type(" left");
    await toEnd(other);
    await other.keyboard.type("right ");
  }
  await expect.poll(() => api.text(ids[0])).toBe("One. left left left left");
  await expect.poll(() => api.text(ids[1])).toBe("right right right right ");
  await expect(manuscript(page)).toHaveText("One. left left left left");

  // The second window makes its own the primary one. The first goes on with the text it has.
  await openTool(other, "Drafts");
  await act(other, "Other", "Make primary");
  await other.getByRole("button", { name: "Make primary", exact: true }).filter({ visible: true }).click();
  await expect(inList(other, "Other")).toContainText("Primary");
  await page.keyboard.type(" on");
  await expect.poll(() => api.text(ids[0])).toBe("One. left left left left on");
  expect(await api.text(ids[1])).toBe("right right right right ");
  await page.reload();
  // The chapter opens with its primary draft now.
  await expect(manuscript(page)).toHaveText("right right right right ");
});

test("versions and comments belong to the draft they were made in", async ({ page, api }) => {
  const { id, ids } = await book(api, "Belonging", ["Other"], ["The first lamp"]);
  await api.write(ids[1], ["The other lamp"]);
  const comments = page.getByRole("list", { name: "Comments", exact: true });
  await openBook(page, id);
  await toEnd(page);
  await page.keyboard.press("Alt+Shift+ArrowLeft");
  await page.keyboard.press("Meta+Alt+a");
  await page.getByLabel("New comment").fill("Only on the first");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(comments).toContainText("Only on the first");
  await page.keyboard.press("Meta+s");
  await expect(page.getByText("Saved this version")).toBeVisible();

  await page.getByRole("button", { name: "Draft: First draft. Choose another draft" }).click();
  await page.getByRole("menuitem", { name: "Other", exact: true }).click();
  await expect(manuscript(page)).toHaveText("The other lamp");
  await expect(page.getByText("Only on the first")).toHaveCount(0);
  await expect(manuscript(page).locator(".comment")).toHaveCount(0);
  await openTool(page, "Versions");
  await expect(page.locator("#tools")).not.toContainText("Saved by you");
  await page.keyboard.press("Meta+s");
  await expect(page.locator("#tools")).toContainText("Saved by you");
  expect(await api.call<unknown[]>("GET", `/api/documents/${ids[1]}/versions`)).toHaveLength(1);
  expect(await api.call<unknown[]>("GET", `/api/documents/${ids[0]}/versions`)).toHaveLength(1);
});

test("drafts can be switched and written offline, and both arrive after", async ({ page, context, api, allowed }) => {
  allowed.push(UNREACHABLE);
  const { id, ids } = await book(api, "Offline drafts", ["Other", "Never opened"], ["One."]);
  await openBook(page, id);
  await openTool(page, "Drafts");
  await openRow(page, "Other").click();
  await expect(manuscript(page)).toHaveText("");
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("Two.");
  await expectSaved(page, api, ids[1], "Two.");
  await openRow(page, "First draft").click();
  await expect(manuscript(page)).toHaveText("One.");

  await context.setOffline(true);
  await toEnd(page);
  await page.keyboard.type(" Offline one.");
  await openRow(page, "Other").click();
  await expect(manuscript(page)).toHaveText("Two.");
  await toEnd(page);
  await page.keyboard.type(" Offline two.");
  await openRow(page, "First draft").click();
  await expect(manuscript(page)).toHaveText("One. Offline one.");
  await openRow(page, "Never opened").click();
  await expect(page.locator("#page").getByRole("alert")).toContainText("isn’t stored in this browser".replace("’", "'"));
  await page.screenshot({ path: test.info().outputPath("offline-unopened.png") });
  expect(await api.text(ids[0])).toBe("One.");

  await context.setOffline(false);
  await expect.poll(() => api.text(ids[0])).toBe("One. Offline one.");
  await expect.poll(() => api.text(ids[1])).toBe("Two. Offline two.");
  await expect(manuscript(page)).toHaveText("");
  await expect(savedStatus(page)).toBeVisible();
});

const deletedNote = (page: Page) => page.getByRole("alert").filter({ hasText: "was deleted" });
async function makePrimary(page: Page, name: string) {
  await act(page, name, "Make primary");
  await page.getByRole("button", { name: "Make primary", exact: true }).filter({ visible: true }).click();
  await expect(inList(page, name)).toContainText("Primary");
}
async function deleteDraft(page: Page, name: string) {
  await act(page, name, "Delete");
  await page.getByRole("button", { name: "Delete draft" }).click();
  await expect(inList(page, name)).toHaveCount(0);
  await expect(page.locator("[popover]").filter({ hasText: `Deleted “${name}”` })).toBeVisible();
}

test("a draft deleted in another window says so where it is open, and comes back with every word", async ({ page, context, api }) => {
  const { id, ids, chapter } = await book(api, "Deleted elsewhere", ["Other"], ["One."]);
  const other = await context.newPage();
  await other.goto(`/projects/${id}?node=${chapter}&draft=${ids[1]}`);
  await manuscript(other).focus();
  await other.keyboard.type("Before.");
  await expectSaved(other, api, ids[1], "Before.");
  await openBook(page, id);
  await openTool(page, "Drafts");
  await deleteDraft(page, "Other");

  await other.bringToFront();
  await toEnd(other);
  await other.keyboard.type(" After.");
  await expect(deletedNote(other)).toContainText("The draft “Other” was deleted in another window. Its text is kept");
  await other.keyboard.type(" And on.");
  await expect(manuscript(other)).toHaveText("Before. After. And on.");
  await expect(deletedNote(other)).toBeVisible();
  await other.screenshot({ path: test.info().outputPath("deleted.png") });

  // The address still names it, so a reload offers the same.
  await other.waitForTimeout(1_500);
  await other.reload();
  await expect(manuscript(other)).toHaveText("Before. After. And on.");
  await expect(deletedNote(other)).toContainText("The draft “Other” was deleted. Its text");
  await other.setViewportSize({ width: 375, height: 700 });
  await other.screenshot({ path: test.info().outputPath("deleted-phone.png") });
  await other.getByRole("button", { name: "Restore this draft" }).click();
  await expect(deletedNote(other)).toHaveCount(0);
  expect((await drafts(api, chapter)).map((draft) => draft.id)).toEqual(ids);
  expect(await api.text(ids[1])).toBe("Before. After. And on.");

  // And the list has the ones nobody has open.
  await page.bringToFront();
  await page.reload();
  await expect(inList(page, "Other")).toBeVisible();
  await deleteDraft(page, "Other");
  await page.reload();
  await page.getByText("Deleted drafts (1)").click();
  await expect(page.getByRole("list", { name: "Deleted drafts" })).toContainText("4 words");
  await page.screenshot({ path: test.info().outputPath("deleted-list.png") });
  await page.getByRole("button", { name: "Restore Other" }).click();
  await expect(openRow(page, "Other")).toBeVisible();
  await expect(page.getByText(/^Deleted drafts/)).toHaveCount(0);
  await openRow(page, "Other").click();
  await expect(manuscript(page)).toHaveText("Before. After. And on.");
});

test("the draft a writer is in stays when another window makes a different one primary, also when it is deleted then", async ({ page, context, api }) => {
  const { id, ids, chapter } = await book(api, "Primary elsewhere", ["Other"], ["One."]);
  await api.write(ids[1], ["The other text."]);
  await api.addNode(id);
  const other = await context.newPage();
  await openBook(other, id, chapter);
  await toEnd(other);
  await other.keyboard.type(" Two.");
  await openBook(page, id, chapter);
  await openTool(page, "Drafts");
  await makePrimary(page, "Other");

  // This brings the writer's window the chapters as the server has them now.
  await other.bringToFront();
  await row(other, /Chapter 2/).hover();
  await other.getByRole("button", { name: "Actions for Chapter 2" }).click();
  await other.getByRole("menuitem", { name: "Duplicate", exact: true }).filter({ visible: true }).click();
  await expect(row(other, /Chapter 3/)).toBeVisible();
  await expect(manuscript(other)).toHaveText("One. Two.");
  await expect(other).toHaveURL(new RegExp(`draft=${chapter}`));
  await toEnd(other);
  await other.keyboard.type(" Three.");
  await expect.poll(() => api.text(chapter)).toBe("One. Two. Three.");

  await page.bringToFront();
  await deleteDraft(page, "First draft");
  await other.bringToFront();
  await other.keyboard.type(" Four.");
  await expect(deletedNote(other)).toContainText("The draft “First draft” was deleted in another window.");
  await expect(manuscript(other)).toHaveText("One. Two. Three. Four.");
  await expect.poll(async () => (await api.call<Draft[]>("GET", `/api/nodes/${chapter}/drafts?deleted=1`))[0].wordCount).toBe(4);
  expect(await api.text(ids[1])).toBe("The other text.");
  await other.getByRole("button", { name: "Open the primary draft" }).click();
  await expect(manuscript(other)).toHaveText("The other text.");
  await expect(deletedNote(other)).toHaveCount(0);
});

test("a window that never heard of the new primary draft keeps its text when its draft is deleted", async ({ page: other, api, allowed }) => {
  // The question whether the chapter is deleted too.
  allowed.push(/404 \(Not Found\).*\/drafts/);
  const { id, ids, chapter } = await book(api, "Never heard", ["Other"], ["One."]);
  await openBook(other, id, chapter);
  await toEnd(other);
  await api.call("PATCH", `/api/documents/${ids[1]}`, { isPrimary: true });
  await api.call("PATCH", `/api/documents/${chapter}`, { deleted: true });
  await other.keyboard.type(" Two.");
  await expect(deletedNote(other)).toContainText("“First draft”");
  await other.keyboard.type(" Three.");
  await expect(manuscript(other)).toHaveText("One. Two. Three.");
  await expect(other).toHaveURL(new RegExp(`draft=${chapter}`));
  await expect(savedStatus(other)).toBeVisible();
  await other.reload();
  await expect(manuscript(other)).toHaveText("One. Two. Three.");
  await other.getByRole("button", { name: "Restore this draft" }).click();
  await expect(deletedNote(other)).toHaveCount(0);
  await expect.poll(() => api.text(chapter)).toBe("One. Two. Three.");

  // Its whole chapter goes.
  await api.call("PATCH", `/api/nodes/${chapter}`, { deleted: true });
  await toEnd(other);
  await other.keyboard.type(" Four.");
  await expect(deletedNote(other)).toContainText("This chapter was deleted in another window.");
  await other.getByRole("button", { name: "Restore this chapter" }).click();
  await expect(deletedNote(other)).toHaveCount(0);
  await expect(manuscript(other)).toHaveText("One. Two. Three. Four.");
  await expect.poll(() => api.text(chapter)).toBe("One. Two. Three. Four.");
});

test("a book deleted in another window says so, keeps what is written, and can be restored from here", async ({ page, openBrowser, api, allowed }) => {
  // The questions whether the chapter and the book are deleted too.
  allowed.push(/ 404 .*\/api\/(nodes\/[\w-]+\/drafts|projects\/[\w-]+\))/);
  const { id, chapter } = await book(api, "Gone book", [], ["One."]);
  const other = await (await openBrowser()).newPage();
  await openBook(other, id);
  await expect(manuscript(other)).toHaveText("One.");
  await expect(savedStatus(other)).toBeVisible();

  await page.goto("/");
  await api.call("PATCH", `/api/projects/${id}`, { deleted: true });
  await toEnd(other);
  await other.keyboard.type(" Two.");
  await expect(deletedNote(other)).toContainText("This book was deleted in another window. Its text is kept");
  await expect(other.getByRole("link", { name: "Go to the shelf" })).toBeVisible();
  await other.keyboard.type(" Three.");
  await expect(manuscript(other)).toHaveText("One. Two. Three.");
  await other.screenshot({ path: test.info().outputPath("book-deleted.png") });
  await other.getByRole("button", { name: "Restore this book" }).click();
  await expect(deletedNote(other)).toHaveCount(0);
  await other.keyboard.press("ControlOrMeta+End");
  await expect.poll(() => api.text(chapter)).toBe("One. Two. Three.");
  await page.reload();
  await expect(page.getByText("Gone book").first()).toBeVisible();
});

/* ---- An old version beside the text ---- */

for (const [width, height] of [[1440, 900], [390, 844]]) {
  test(`a version shows what has changed since, at ${width} by ${height}`, async ({ openBrowser, api }) => {
    const { id, chapter } = await book(api, "Since then", [], ["The lamp was lit.", "Nobody came to the harbour that night.", "A paragraph nobody liked."]);
    await api.call("POST", `/api/documents/${chapter}/versions`, { name: "Before the storm" });
    const phone = width < 768;
    const page = await (await openBrowser({ viewport: { width, height }, ...(phone && { hasTouch: true, isMobile: true }) })).newPage();
    await openBook(page, id);
    await manuscript(page).getByText("harbour").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" But we did.");
    await openTool(page, "Versions");
    await page.getByRole("button", { name: /^Before the storm/ }).click();
    const open = page.getByRole("button", { name: "Compare with now" });
    await open.click();
    const dialog = page.getByRole("dialog", { name: "Before the storm, compared with now" });
    await expect(dialog.getByRole("insertion")).toHaveText([" But we did."]);
    await expect(dialog.getByRole("deletion")).toHaveCount(0);
    await expect(dialog.getByText("1 change", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Next change" }).click();
    await expect(dialog.getByText("1 of 1 change", { exact: true })).toBeVisible();
    // What is the same is on both sides where there is room, and once on a phone.
    await expect(dialog.getByText("The lamp was lit.").filter({ visible: true })).toHaveCount(phone ? 1 : 2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    await page.screenshot({ path: test.info().outputPath("version.png") });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();
    // From here to the old words and back.
    await page.getByRole("button", { name: "Restore this version" }).click();
    await expect(manuscript(page)).not.toContainText("But we did.");
    await open.click();
    await expect(dialog.getByText("The words are the same now.")).toBeVisible();
  });
}

/* ---- Two drafts beside each other ---- */

const compareView = (page: Page) => page.getByRole("group", { name: "Compare drafts" });
const side = (page: Page, name: "Left" | "Right") => page.getByRole("region", { name: `${name} draft` });
const textOn = (page: Page, name: "Left" | "Right") => page.getByRole("textbox", { name: new RegExp(`^${name} draft, `) });
const openCompare = async (page: Page, projectId: string, left: string, right: string) => {
  await page.goto(`/projects/${projectId}?node=${left}&view=compare&left=${left}&right=${right}`);
  await expect(compareView(page)).toBeVisible();
};

const WORDS = {
  who: ["Ines", "the ferryman", "Marta", "old Tobias", "the harbour master", "her sister", "a boy with a lantern", "the widow Carrow", "Captain Reyes", "the schoolteacher"],
  did: ["carried", "remembered", "folded", "mended", "ignored", "counted", "buried", "described", "followed", "painted", "lowered", "traded", "polished", "doubted"],
  how: ["slowly", "without a word", "in the half dark", "as though it were borrowed", "twice that winter", "under the stairs", "before anybody woke", "with both hands", "in spite of the rain", "laughing"],
  what: ["letters", "compass", "fishing nets", "violin", "ledger", "copper kettle", "orchard", "photograph", "promise", "boathouse key", "map of the islands", "gravestone", "winter coat", "telescope", "clock"],
  kind: ["broken", "salt-stained", "unfinished", "second", "heavy", "forgotten", "yellow", "expensive", "crooked", "familiar", "silent", "borrowed"],
  then: ["and the tide kept its own time", "because nobody had asked", "while the bells rang from the mainland", "until the candle gave out", "although the road was closed", "so the house grew quiet again", "and that was the end of it", "which surprised them both"],
};
/** Prose in which hardly any two sentences are alike, as in a real chapter. */
function story(words: number, seed = 7): string[] {
  let next = seed;
  const pick = (list: string[]) => list[(next = (next * 48_271) % 2_147_483_647) % list.length];
  const paragraphs: string[] = [];
  for (let count = 0; count < words; ) {
    const paragraph = Array.from({ length: 2 + (next % 6) }, () => {
      const sentence = `${pick(WORDS.who)} ${pick(WORDS.did)} the ${pick(WORDS.kind)} ${pick(WORDS.what)} ${pick(WORDS.how)}, ${pick(WORDS.then)}.`;
      return sentence[0].toUpperCase() + sentence.slice(1);
    }).join(" ");
    paragraphs.push(paragraph);
    count += paragraph.split(" ").length;
  }
  return paragraphs;
}

/** What is marked on a side and what is not, word by word. */
const marksOn = (page: Page, name: "Left" | "Right") =>
  textOn(page, name).evaluate((element) => {
    const marked: string[] = [];
    const plain: string[] = [];
    const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const words = walk.currentNode.textContent!.match(/[\p{L}\p{N}]+/gu) ?? [];
      (walk.currentNode.parentElement!.closest(".compare-words") ? marked : plain).push(...words);
    }
    return { marked, plain };
  });

async function twoDrafts(api: Api, title: string, left: string[], right: string[]) {
  const made = await book(api, title, ["Second"], left);
  await api.write(made.ids[1], right);
  return made;
}

test("comparing marks what was added, removed, changed, moved, split and joined in a long chapter, and nothing else", async ({ page, api }) => {
  const left = story(4_000);
  const right = [...left];
  right[3] = right[3].replace(" the ", " her own ");
  const halves = right[10].split(". ");
  const middle = halves.length >> 1;
  right.splice(10, 1, `${halves.slice(0, middle).join(". ")}.`, halves.slice(middle).join(". "));
  right.splice(21, 2, `${right[21]} ${right[22]}`);
  const [moved] = right.splice(30, 1);
  right.splice(38, 0, moved);
  right.splice(45, 0, "A paragraph that only the second draft has, about the lighthouse and its keeper.");
  right.splice(52, 1);
  const { id, ids } = await twoDrafts(api, "Marks", left, right);
  await openCompare(page, id, ids[0], ids[1]);
  await expect(compareView(page).getByText(/^\d+ changes$/)).toBeVisible();
  const [a, b] = [await marksOn(page, "Left"), await marksOn(page, "Right")];
  // Without what is marked, both sides read the same.
  expect(a.plain).toEqual(b.plain);
  expect([...a.plain, ...a.marked].length).toBe(left.join(" ").match(/[\p{L}\p{N}]+/gu)!.length);
  const count = await compareView(page).getByText(/^\d+ changes$/).textContent();
  test.info().annotations.push({ type: "marks", description: `${count}, left ${a.marked.length} of ${a.plain.length}, right ${b.marked.length}` });
  expect(b.marked.join(" ")).toContain("about the lighthouse and its keeper");
  expect(b.marked.join(" ")).toContain("her own");
  // Six edits, and about the paragraphs they touched. Not half the chapter.
  expect(a.marked.length).toBeLessThan(300);
  expect(b.marked.length).toBeLessThan(300);
  await page.screenshot({ path: test.info().outputPath("compare.png") });

  // Every change is reached, in order, and around again.
  const total = parseInt(count!);
  const next = page.getByRole("button", { name: "Next change" });
  for (let i = 1; i <= total; i++) {
    await next.click();
    await expect(compareView(page).getByText(`${i} of ${total} changes`)).toBeVisible();
    const seen = await page.locator(".compare-current").evaluateAll((all) => all.map((one) => {
      const pane = one.closest("section")!.lastElementChild!.getBoundingClientRect();
      const { top, bottom } = one.getBoundingClientRect();
      return bottom > pane.top && top < pane.bottom;
    }));
    expect(seen.length, `change ${i}`).toBeGreaterThan(0);
    expect(seen, `change ${i}`).not.toContain(false);
    if (i === 3) await page.screenshot({ path: test.info().outputPath("compare-split.png") });
  }
  await next.click();
  await expect(compareView(page).getByText(`1 of ${total} changes`)).toBeVisible();
  await page.getByRole("button", { name: "Previous change" }).click();
  await expect(compareView(page).getByText(`${total} of ${total} changes`)).toBeVisible();
});

test("both sides are for writing: marks, saving, undo, bold and comments belong to the side they are in", async ({ page, api }) => {
  const { id, ids } = await twoDrafts(api, "Both sides", ["The lamp was lit.", "She waited."], ["The lamp was out.", "She waited."]);
  await openCompare(page, id, ids[0], ids[1]);
  await expect(side(page, "Left")).toContainText("Primary");
  await expect(side(page, "Right")).not.toContainText("Primary");
  await expect(textOn(page, "Left").locator(".compare-words")).toHaveText(["lit"]);
  await expect(textOn(page, "Right").locator(".compare-words")).toHaveText(["out"]);

  const [left, right] = [textOn(page, "Left"), textOn(page, "Right")];
  await left.getByText("She waited.").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Alone.");
  await expect(left.locator(".compare-words")).toHaveText(["lit", "Alone."]);
  await right.getByText("She waited.").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Long.");
  await expect(right.locator(".compare-words")).toHaveText(["out", "Long"]);
  await expect.poll(() => api.text(ids[0])).toBe("The lamp was lit.\nShe waited. Alone.");
  await expect.poll(() => api.text(ids[1])).toBe("The lamp was out.\nShe waited. Long.");

  // Undo in the left one takes back the left one's words only.
  await left.getByText("She waited.").click();
  await page.keyboard.press("Meta+z");
  await expect(left).not.toContainText("Alone");
  await expect(right).toContainText("Long.");
  await right.getByText("She waited.").click();
  await page.keyboard.press("Meta+z");
  await expect(right).not.toContainText("Long");
  await expect(right).toContainText("The lamp was out.");

  // Bold is a difference too.
  await right.getByText("She waited.").click({ clickCount: 3 });
  await page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: "Bold" }).click();
  await expect(right.locator("strong")).toHaveText("She waited.");
  await expect(compareView(page).getByText("2 changes")).toBeVisible();
  await page.keyboard.press("Meta+b");
  await expect(compareView(page).getByText("1 change", { exact: true })).toBeVisible();

  await page.keyboard.press("Meta+Alt+a");
  await page.getByLabel("New comment").fill("How long?");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(right.locator(".comment")).toHaveText("She waited.");
  await expect(left.locator(".comment")).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("compare-comment.png") });
  await page.getByRole("dialog", { name: /Comments/ }).getByRole("button", { name: "Close", exact: true }).click();

  // Typing until both are the same.
  await right.getByText("out").dblclick();
  await page.keyboard.type("lit");
  await expect(compareView(page).getByText("These drafts are the same")).toBeVisible();
  await expect(page.locator(".compare-words")).toHaveCount(0);

  // Making the right one primary, and leaving and coming back.
  await side(page, "Right").getByRole("button", { name: "Actions for Second" }).click();
  await page.getByRole("menuitem", { name: "Make primary" }).filter({ visible: true }).click();
  await page.getByRole("button", { name: "Make primary", exact: true }).filter({ visible: true }).click();
  await expect(side(page, "Right")).toContainText("Primary");
  await expect(side(page, "Left").getByText("Primary", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(manuscript(page)).toBeVisible();
  await page.goBack();
  await expect(textOn(page, "Left")).toContainText("The lamp was lit.");
  await expect(textOn(page, "Right").locator(".comment")).toHaveText("She waited.");
});

test("other drafts can be chosen to compare, and the sides swapped", async ({ page, api }) => {
  const { id, ids } = await book(api, "Choose", ["Second", "Third"], ["Text one."]);
  await api.write(ids[1], ["Text two."]);
  await api.write(ids[2], ["Text three."]);
  await openBook(page, id);
  await openTool(page, "Drafts");
  await act(page, "Second", "Compare with…");
  await page.getByRole("dialog").getByRole("button", { name: /^Third/ }).click();
  await expect(textOn(page, "Left")).toHaveText("Text two.");
  await expect(textOn(page, "Right")).toHaveText("Text three.");
  await side(page, "Left").getByRole("combobox").selectOption({ label: "First draft (primary)" });
  await expect(textOn(page, "Left")).toHaveText("Text one.");
  await expect(textOn(page, "Left").locator(".compare-words")).toHaveText(["one"]);
  await page.getByRole("button", { name: "Swap sides" }).click();
  await expect(textOn(page, "Right")).toHaveText("Text one.");
  await expect(textOn(page, "Right").locator(".compare-added")).not.toHaveCount(0);
  const answered = page.waitForResponse(`**/api/documents/${ids[2]}/sync`);
  await page.reload();
  await expect(textOn(page, "Left")).toHaveText("Text three.");
  await answered;

  // One of them is deleted in another window while it is written in.
  await expect(side(page, "Left").getByText(/^Saved/).filter({ visible: true }).first()).toBeVisible();
  await toEndOf(page, "Left");
  await api.call("PATCH", `/api/documents/${ids[2]}`, { deleted: true });
  await page.keyboard.type(" Still here.");
  await expect(deletedNote(page)).toContainText("The draft “Third” was deleted in another window.");
  await expect(textOn(page, "Left")).toHaveText("Text three. Still here.");
  await page.screenshot({ path: test.info().outputPath("compare-deleted.png") });
  await page.getByRole("button", { name: "Restore this draft" }).click();
  await expect(deletedNote(page)).toHaveCount(0);
  await expect.poll(() => api.text(ids[2])).toBe("Text three. Still here.");
});

async function toEndOf(page: Page, name: "Left" | "Right") {
  await textOn(page, name).focus();
  await page.keyboard.press("Meta+ArrowDown");
}

test("two drafts of 20,000 words compare, scroll together and stay quick to write in", async ({ page, api }) => {
  test.setTimeout(180_000);
  const left = story(20_000);
  const right = left.flatMap((paragraph, i) =>
    i % 9 === 4 ? [paragraph.replace(" the ", " that ")] : i % 23 === 7 ? [] : i % 31 === 11 ? [paragraph, "A new line about the pelican on the mole."] : [paragraph]);
  const { id, ids } = await twoDrafts(api, "Long", left, right);
  const started = Date.now();
  await openCompare(page, id, ids[0], ids[1]);
  await expect(compareView(page).getByText(/^\d+ changes$/)).toBeVisible({ timeout: 30_000 });
  const opened = Date.now() - started;
  const [a, b] = [await marksOn(page, "Left"), await marksOn(page, "Right")];
  expect(a.plain.join(" ") === b.plain.join(" ")).toBe(true);

  // The paragraph a third of the way down on one side is the one on the other.
  const lines = () => page.evaluate(() =>
    ["Left", "Right"].map((name) => {
      const pane = document.querySelector(`section[aria-label="${name} draft"]`)!.lastElementChild!;
      const box = pane.getBoundingClientRect();
      const y = box.top + box.height * 0.3;
      const at = [...pane.querySelectorAll(".manuscript > *")].find((one) => one.getBoundingClientRect().bottom >= y);
      return at?.textContent?.replace(" that ", " the ").slice(60, 160) ?? "";
    }));
  let together = 0;
  for (let i = 1; i <= 12; i++) {
    await side(page, i % 2 ? "Left" : "Right").locator(".manuscript").evaluate((element, part) => {
      const pane = element.closest("section")!.lastElementChild!;
      pane.scrollTop = pane.scrollHeight * part;
    }, i / 14);
    await page.waitForTimeout(150);
    const [one, other] = await lines();
    if (one === other) together++;
  }

  await page.evaluate(() => {
    const waits: number[] = [];
    Object.assign(window, { waits });
    document.addEventListener("keydown", () => {
      const from = performance.now();
      requestAnimationFrame(() => setTimeout(() => waits.push(performance.now() - from)));
    }, true);
  });
  for (const name of ["Left", "Right"] as const) {
    await toEndOf(page, name);
    await page.keyboard.type("The pelican came back to the mole at noon. ", { delay: 45 });
  }
  const waits = (await page.evaluate(() => (window as unknown as { waits: number[] }).waits)).sort((x, y) => x - y);
  const [half, most] = [waits[waits.length >> 1], waits[Math.floor(waits.length * 0.95)]];
  test.info().annotations.push({ type: "speed", description: `open and compared ${opened} ms, key to paint ${half.toFixed(0)} ms median, ${most.toFixed(0)} ms at 95 %, worst ${waits.at(-1)!.toFixed(0)}, together ${together}/12` });
  expect(together).toBeGreaterThanOrEqual(11);
  expect(half).toBeLessThan(50);
  expect(most).toBeLessThan(120);
  await expect.poll(async () => (await api.text(ids[1])).endsWith("at noon. "), { timeout: 20_000 }).toBe(true);
});

for (const [width, height] of [[375, 812], [844, 390], [768, 1024]]) {
  test(`comparing at ${width} by ${height} shows one side at a time, at the same place`, async ({ openBrowser, api }) => {
    const left = story(3_000);
    const right = left.map((paragraph, i) => (i % 6 === 2 ? paragraph.replace(" the ", " that ") : paragraph));
    const { id, ids } = await twoDrafts(api, "Narrow", left, right);
    const page = await (await openBrowser({ viewport: { width, height }, hasTouch: true, isMobile: true })).newPage();
    await openBook(page, id);
    await openTool(page, "Drafts");
    await act(page, "Second", "Compare with…");
    const which = page.getByRole("group", { name: "Side to show" });
    await expect(which.getByRole("button")).toHaveText(["Left: First draft", "Right: Second"]);
    await expect(compareView(page).getByText(/^\d+ changes$/)).toBeVisible();
    await expect(textOn(page, "Left")).toBeInViewport();
    await page.getByRole("button", { name: "Next change" }).tap();
    await page.getByRole("button", { name: "Next change" }).tap();
    const current = page.locator(".compare-current").filter({ visible: true });
    const before = (await current.boundingBox())!.y;
    await page.screenshot({ path: test.info().outputPath("narrow-left.png") });
    await which.getByRole("button", { name: "Right: Second" }).tap();
    await expect(textOn(page, "Right")).toBeInViewport();
    expect(Math.abs((await current.boundingBox())!.y - before)).toBeLessThan(60);
    await textOn(page, "Right").locator("p").nth(2).tap();
    await page.keyboard.type("Here. ");
    await expect.poll(() => api.text(ids[1])).toContain("Here. ");
    expect(await api.text(ids[0])).not.toContain("Here. ");
    await page.screenshot({ path: test.info().outputPath("narrow-right.png") });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    const small = await compareView(page).locator("button:visible, select:visible").evaluateAll((all) =>
      all.filter((one) => one.getBoundingClientRect().height < 43.5).map((one) => one.getAttribute("aria-label") ?? one.textContent));
    expect(small).toEqual([]);
  });
}
