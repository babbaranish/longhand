import type { Page } from "@playwright/test";
import { expect, test, type Api } from "./fixtures";
import { prose } from "./prose";
import { closeTool, manuscript, openBook, openChapters, row, undoIn } from "./workspace";

/** Chapters as the server has them, children after their parent. */
async function order(api: Api, projectId: string) {
  const tree = await api.tree(projectId);
  const inside = (parentId: string | null, depth: number): string[] =>
    tree.filter((node) => node.parentId === parentId).sort((a, b) => a.position - b.position)
      .flatMap((node) => ["  ".repeat(depth) + node.title, ...inside(node.id, depth + 1)]);
  return inside(null, 0);
}
/** The same list read from the screen. */
const shown = (page: Page) =>
  page.getByRole("tree", { name: "Chapters" }).getByRole("treeitem").evaluateAll((rows) =>
    rows.filter((item) => !item.dataset.row?.startsWith("section:"))
      .map((item) => "  ".repeat(Number(item.ariaLevel) - 1) + item.querySelector("[title]")?.textContent));

async function threeChapters(api: Api) {
  const { id } = await api.createBook("Order");
  const [first] = await api.tree(id);
  await api.call("PATCH", `/api/nodes/${first.id}`, { title: "Ash" });
  await api.addNode(id, { title: "Birch" });
  await api.addNode(id, { title: "Cedar" });
  return id;
}

async function choose(page: Page, name: RegExp, item: string | RegExp) {
  await row(page, name).hover();
  await row(page, name).getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: item, exact: typeof item === "string" }).click();
}

async function expectOrder(page: Page, api: Api, id: string, wanted: string[]) {
  await expect.poll(() => shown(page)).toEqual(wanted);
  await expect.poll(() => order(api, id)).toEqual(wanted);
  await page.reload();
  await expect(manuscript(page)).toBeVisible();
  expect(await shown(page)).toEqual(wanted);
}

test("create and rename chapters, parts and scenes", async ({ page, api }) => {
  const { id } = await api.createBook("Creating");
  await openBook(page, id);
  const add = async (kind: string, title: string) => {
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("menuitem", { name: kind, exact: true }).click();
    await page.getByRole("textbox", { name: /^Title of / }).fill(title);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("treeitem", { name: new RegExp(`${title}, `) })).toBeVisible();
  };
  await add("Chapter", "Second");
  await add("Scene", "At the door");
  await add("Part", "Part of the north");
  // As a person would, not in the same instant as the new part opens.
  await page.waitForTimeout(500);
  await row(page, /^Chapter 1/).focus();
  await page.keyboard.press("F2");
  await page.getByRole("textbox", { name: "Title of Chapter 1" }).fill("Opening");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  await row(page, /Second, /).dblclick();
  await page.waitForTimeout(300);
  await page.getByRole("textbox", { name: /^Title of / }).fill("Not this");
  await page.keyboard.press("Escape");
  await expectOrder(page, api, id, ["Opening", "Second", "  At the door", "Part of the north"]);
});

for (const [where, viewport] of [["a desktop", { width: 1440, height: 900 }], ["a phone", { width: 390, height: 844 }]] as const) {
  test(`after naming a new chapter the writer is in its text, on ${where}`, async ({ openBrowser, api }) => {
    const id = await threeChapters(api);
    const ash = (await api.tree(id)).find((node) => node.title === "Ash")!;
    const phone = viewport.width < 768;
    const page = await (await openBrowser({ viewport, ...(phone && { hasTouch: true, isMobile: true }) })).newPage();
    await openBook(page, id, ash.id);
    await openChapters(page);
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("menuitem", { name: "Chapter", exact: true }).click();
    await page.getByRole("textbox", { name: /^Title of / }).fill("Alder");
    await page.keyboard.press("Enter");
    // Next to the chapter that was open, not at the end of the book.
    await expect.poll(() => order(api, id)).toEqual(["Ash", "Alder", "Birch", "Cedar"]);
    if (phone) await expect(page.getByRole("dialog")).toHaveCount(0);
    else {
      await expect(manuscript(page)).toBeFocused();
      await page.keyboard.type("Straight on.");
      const alder = (await api.tree(id)).find((node) => node.title === "Alder")!;
      // Not after an empty line that Enter made.
      await expect.poll(() => api.text(alder.id)).toBe("Straight on.");
      await expect(manuscript(page).locator("p")).toHaveCount(1);
    }

    // A plain rename leaves the writer in the list.
    const tree = await openChapters(page);
    await choose(page, /Alder, /, "Rename");
    await tree.getByRole("textbox").fill("Elder");
    await page.keyboard.press("Enter");
    await expect(row(page, /Elder, /)).toBeFocused();
  });
}

test("a new chapter goes below the open one, in its part, also from a scene in it", async ({ page, api }) => {
  const { id } = await api.createBook("Places");
  const part = await api.addNode(id, { kind: "part", title: "North" });
  const inside = await api.addNode(id, { title: "Fir", parentId: part.id });
  await api.addNode(id, { title: "Gorse", parentId: part.id });
  const scene = await api.addNode(id, { kind: "scene", title: "Dusk", parentId: inside.id });
  await openBook(page, id);
  await row(page, /Dusk, /).click();
  await expect(page).toHaveURL(new RegExp(scene.id));
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("menuitem", { name: "Chapter", exact: true }).click();
  await page.getByRole("textbox", { name: /^Title of / }).fill("Fern");
  await page.keyboard.press("Enter");
  await expect.poll(() => order(api, id)).toEqual(["Chapter 1", "North", "  Fir", "    Dusk", "  Fern", "  Gorse"]);
});

test("Move to… puts a chapter anywhere, and gives the focus back", async ({ page, api }) => {
  const id = await threeChapters(api);
  const part = await api.addNode(id, { kind: "part", title: "North" });
  await api.addNode(id, { title: "Fir", parentId: part.id });
  await openBook(page, id);
  await choose(page, /Ash, /, "Move to…");
  const dialog = page.getByRole("dialog", { name: "Move Chapter 1, Ash" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(row(page, /Ash, /)).toBeFocused();
  await choose(page, /Ash, /, "Move to…");
  await dialog.getByLabel("Into").selectOption({ label: "Part 1, North" });
  await dialog.getByLabel("Place").selectOption("First");
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect(row(page, /Ash, /)).toBeFocused();
  await expectOrder(page, api, id, ["Birch", "Cedar", "North", "  Ash", "  Fir"]);
});

test("the chapter list leads to the deleted chapters", async ({ page, api }) => {
  const id = await threeChapters(api);
  const birch = (await api.tree(id)).find((node) => node.title === "Birch")!;
  await api.call("PATCH", `/api/nodes/${birch.id}`, { deleted: true });
  await openBook(page, id);
  await page.getByRole("link", { name: "Deleted chapters" }).click();
  await expect(page).toHaveURL(`/projects/${id}/details#deleted-chapters`);
  await expect(page.getByRole("button", { name: "Restore Birch" })).toBeInViewport();
});

test("a message with Undo covers no text, waits while it is looked at, and then leaves", async ({ page, api }) => {
  const id = await threeChapters(api);
  await page.clock.install();
  await openBook(page, id);
  const message = page.locator("[data-toast-id]").filter({ hasText: "Deleted" });
  const clear = async () => {
    const box = (await message.boundingBox())!;
    const text = (await manuscript(page).boundingBox())!;
    return box.x + box.width <= text.x || box.x >= text.x + text.width;
  };
  for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(size);
    await choose(page, /Birch, /, "Delete");
    await expect(message).toBeVisible();
    expect(await clear()).toBe(true);
    // The other corner while the list is closed.
    await page.getByRole("button", { name: "Chapters", exact: true }).click();
    await expect(page.locator("#chapters")).toBeHidden();
    expect(await clear()).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`undo-${size.width}.png`) });
    await page.getByRole("button", { name: "Chapters", exact: true }).click();
    await undoIn(page, 'Deleted "Birch"').click();
    await expect(message).toHaveCount(0);
    await expect(row(page, /Birch, /)).toBeVisible();
  }

  await page.mouse.move(700, 300);
  await choose(page, /Birch, /, "Delete");
  await expect(message).toBeVisible();
  await page.mouse.move(700, 300);
  await page.clock.runFor(15_000);
  await expect(message).toBeVisible();
  // From the keyboard, and then it waits.
  await page.keyboard.press("F8");
  await expect(undoIn(page, 'Deleted "Birch"')).toBeFocused();
  await page.clock.runFor(60_000);
  await expect(message).toBeVisible();
  await row(page, /Cedar, /).focus();
  await message.hover();
  await page.clock.runFor(60_000);
  await expect(message).toBeVisible();
  await page.mouse.move(700, 300);
  await page.clock.runFor(21_000);
  await expect(message).toHaveCount(0);
  await expect.poll(() => shown(page)).toEqual(["Ash", "Cedar"]);
});

test("F8 goes to the newest message that offers something, also below an older error", async ({ page, api, allowed }) => {
  allowed.push(/Failed to load resource.* 500 /);
  const id = await threeChapters(api);
  await openBook(page, id);
  await page.route("**/api/nodes/*", (route) => (route.request().postDataJSON()?.title
    ? route.fulfill({ status: 500, json: { error: { code: "server", message: "The test server said no." } } })
    : route.continue()));
  await choose(page, /Ash, /, "Rename");
  await page.keyboard.type("Alder");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: 'The title "Alder" was not saved.' })).toBeVisible();
  await page.keyboard.press("F8");
  await expect(page.getByRole("button", { name: "Try again" })).toBeFocused();
  await choose(page, /Birch, /, "Delete");
  await expect(undoIn(page, 'Deleted "Birch"')).toBeVisible();
  await page.keyboard.press("F8");
  await expect(undoIn(page, 'Deleted "Birch"')).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row(page, /Birch, /)).toBeVisible();
});

test("the tips show the keys of the writer's own computer", async ({ openBrowser, api }) => {
  const { id } = await api.createBook("Keys");
  for (const [platform, keys] of [["MacIntel", "⌘F"], ["Linux x86_64", "Ctrl+F"]]) {
    const context = await openBrowser();
    await context.addInitScript((value) => Object.defineProperty(navigator, "platform", { get: () => value }), platform);
    const page = await context.newPage();
    // A page that differs from the one the server sent is an error in the console, which fails the test.
    await openBook(page, id);
    const search = page.getByRole("group", { name: "Tools" }).getByRole("button", { name: "Search", exact: true });
    await expect(search).toHaveAccessibleDescription(keys);
    await expect(page.getByRole("group", { name: "Tools" }).getByRole("button", { name: "Goals", exact: true })).toHaveAccessibleDescription("");
  }
});

test("on a phone a message is clear of the bars at the bottom", async ({ openBrowser, api }) => {
  const id = await threeChapters(api);
  const page = await (await openBrowser({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
  await openBook(page, id);
  await openChapters(page);
  await row(page, /Birch, /).getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await closeTool(page);
  const message = page.locator("[data-toast-id]").filter({ hasText: "Deleted" });
  await expect(message).toBeVisible();
  const box = (await message.boundingBox())!;
  const toolbar = (await page.getByRole("toolbar").filter({ visible: true }).first().boundingBox())!;
  expect(toolbar.y).toBeLessThan((await page.getByRole("navigation", { name: "Book" }).boundingBox())!.y);
  expect(box.y + box.height).toBeLessThanOrEqual(toolbar.y);
  await page.screenshot({ path: test.info().outputPath("undo-phone.png") });
});

test("the tools have names where there is room, and their tips have the keys", async ({ page, api }) => {
  const { id } = await api.createBook("A Very Long Title for a Book That Goes On and On Until the Whole Bar Is Full of It and Then Some");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, prose(12_000));
  await openBook(page, id);
  const bar = page.getByRole("banner");
  const name = bar.locator("p").first();
  const tools = bar.getByRole("group", { name: "Tools" });
  const height = async () => (await bar.boundingBox())!.height;
  for (const width of [1440, 1280, 1200, 1024]) {
    await page.setViewportSize({ width, height: 720 });
    for (const name of ["Outline", "Drafts", "Versions", "Checks", "Goals"]) {
      const word = tools.getByRole("button", { name, exact: true }).getByText(name, { exact: true });
      if (width >= 1200) await expect(word).toBeVisible();
      else await expect(word).toBeHidden();
    }
    // Nothing lies over anything else, or sticks out.
    const boxes = await bar.locator("a, button, header > div > p").filter({ visible: true }).evaluateAll((all) =>
      all.map((one) => one.getBoundingClientRect()).map(({ left, right }) => [left, right]).sort(([a], [b]) => a - b));
    boxes.forEach(([left], i) => { if (i) expect(left).toBeGreaterThanOrEqual(boxes[i - 1][1] - 0.5); });
    expect(boxes.at(-1)![1]).toBeLessThanOrEqual(width);
    expect(await height()).toBe(48);
    expect((await name.boundingBox())!.width).toBeGreaterThan(80);
    await page.screenshot({ path: test.info().outputPath(`bar-${width}.png`), clip: { x: 0, y: 0, width, height: 120 } });
  }
  await tools.getByRole("button", { name: "Search", exact: true }).hover();
  await expect(bar.getByText(/^Search(⌘F|Ctrl\+F)$/)).toBeVisible();
  await bar.getByRole("link", { name: "Keyboard shortcuts" }).click();
  await expect(page).toHaveURL("/settings#shortcuts");
});

test("the new chapter shortcut adds a chapter ready to write in", async ({ page, api }) => {
  const id = await threeChapters(api);
  await openBook(page, id);
  await page.keyboard.press("Meta+Alt+n");
  await expect(row(page, /^Chapter 2, /)).toHaveAttribute("aria-selected", "true");
  await page.waitForTimeout(500);
  await page.keyboard.type("Straight in.");
  await expect(manuscript(page)).toHaveText("Straight in.");
  await expect.poll(() => order(api, id)).toEqual(["Ash", "", "Birch", "Cedar"]);
});

test("a real mouse drag reorders, and the order is kept", async ({ page, api }) => {
  const id = await threeChapters(api);
  await openBook(page, id);
  const from = (await row(page, /Ash, /).boundingBox())!;
  const to = (await row(page, /Cedar, /).boundingBox())!;
  await page.mouse.move(from.x + 60, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + from.height / 2 + 12, { steps: 4 });
  await page.mouse.move(from.x + 60, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  await expectOrder(page, api, id, ["Birch", "Cedar", "Ash"]);
});

test("the keyboard reorders, and Escape puts the row back", async ({ page, api }) => {
  const press = async (key: string) => {
    await page.keyboard.press(key);
    await page.waitForTimeout(150);
  };
  const id = await threeChapters(api);
  await openBook(page, id);
  const cedar = row(page, /Cedar, /);
  const said = page.getByRole("status").or(page.locator("[aria-live=assertive]"));
  await cedar.focus();
  await press("Space");
  await expect(said.filter({ hasText: /Picked up|is where it started/ })).toHaveCount(1);
  await press("ArrowUp");
  await press("Escape");
  expect(await shown(page)).toEqual(["Ash", "Birch", "Cedar"]);
  await cedar.focus();
  await press("Space");
  await expect(said.filter({ hasText: /Picked up|is where it started/ })).toHaveCount(1);
  await press("ArrowUp");
  await expect(said.filter({ hasText: "before Birch" })).toHaveCount(1);
  await press("ArrowUp");
  await expect(said.filter({ hasText: "before Ash" })).toHaveCount(1);
  await press("Space");
  await expectOrder(page, api, id, ["Cedar", "Ash", "Birch"]);
});

test("picking a row up with Space says so", async ({ page, api }) => {
  const id = await threeChapters(api);
  await openBook(page, id);
  await row(page, /Cedar, /).focus();
  await page.keyboard.press("Space");
  // It has to stay long enough for a screen reader to read it.
  await page.waitForTimeout(300);
  const said = await page.locator("[role=status], [aria-live]").allTextContents();
  expect(said.join(" ")).toContain("Picked up Chapter 3, Cedar");
});

test("the menu reorders and moves chapters in and out of a part", async ({ page, api }) => {
  const id = await threeChapters(api);
  await api.addNode(id, { kind: "part", title: "North" });
  await openBook(page, id);
  await choose(page, /Ash, /, "Move down");
  await expect.poll(() => shown(page)).toEqual(["Birch", "Ash", "Cedar", "North"]);
  await choose(page, /Birch, /, /^Move into Part 1, North/);
  await choose(page, /Cedar, /, /^Move into Part 1, North/);
  await expectOrder(page, api, id, ["Ash", "North", "  Birch", "  Cedar"]);
  await choose(page, /Birch, /, "Move out of part");
  await expectOrder(page, api, id, ["Ash", "North", "  Cedar", "Birch"]);
});

test("duplicate copies the text and the scenes", async ({ page, api }) => {
  const id = await threeChapters(api);
  const birch = (await api.tree(id)).find((node) => node.title === "Birch")!;
  const scene = await api.addNode(id, { kind: "scene", parentId: birch.id, title: "Dawn" });
  await api.write(birch.id, ["Birch text."]);
  await api.write(scene.id, ["Dawn text."]);
  await openBook(page, id, birch.id);
  // Words still on their way must be in the copy too.
  await manuscript(page).focus();
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.type(" And more.");
  await choose(page, /Birch, /, "Duplicate");
  await expectOrder(page, api, id, ["Ash", "Birch", "  Dawn", "Birch (copy)", "  Dawn", "Cedar"]);
  const copy = (await api.tree(id)).find((node) => node.title === "Birch (copy)")!;
  const copiedScene = (await api.tree(id)).find((node) => node.parentId === copy.id)!;
  expect(await api.text(copy.id)).toBe("Birch text. And more.");
  expect(await api.text(copiedScene.id)).toBe("Dawn text.");
});

test("deleting can be undone, with the last words typed", async ({ page, api }) => {
  const id = await threeChapters(api);
  const birch = (await api.tree(id)).find((node) => node.title === "Birch")!;
  await openBook(page, id, birch.id);
  await manuscript(page).focus();
  await page.keyboard.type("Last words.");
  await choose(page, /Birch, /, "Delete");
  await expect.poll(() => shown(page)).toEqual(["Ash", "Cedar"]);
  await undoIn(page, 'Deleted "Birch"').click();
  await expect.poll(() => shown(page)).toEqual(["Ash", "Birch", "Cedar"]);
  await expect(manuscript(page)).toHaveText("Last words.");
  await expect.poll(() => api.text(birch.id)).toBe("Last words.");
  await choose(page, /Birch, /, "Delete");
  await expectOrder(page, api, id, ["Ash", "Cedar"]);
});

test("chapters go into an act and out again, and a copy without a title keeps to its number", async ({ page, api }) => {
  const id = await threeChapters(api);
  await openBook(page, id);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("menuitem", { name: "Act", exact: true }).click();
  await page.getByRole("textbox", { name: /^Title of / }).fill("Arrival");
  await page.keyboard.press("Enter");
  await choose(page, /Ash, /, /^Move into Act 1, Arrival/);
  await choose(page, /Birch, /, /^Move into Act 1, Arrival/);
  await expectOrder(page, api, id, ["Cedar", "Arrival", "  Ash", "  Birch"]);
  await choose(page, /Ash, /, "Move out of act");
  await expectOrder(page, api, id, ["Cedar", "Arrival", "  Birch", "Ash"]);

  await row(page, /Ash, /).focus();
  await page.keyboard.press("F2");
  await page.getByRole("textbox", { name: /^Title of / }).fill("");
  await page.keyboard.press("Enter");
  await choose(page, /^Chapter 3/, "Duplicate");
  await expect(row(page, /^Chapter 4/)).toBeVisible();
  expect((await order(api, id)).slice(-2)).toEqual(["", ""]);
});

test("a long press on a phone drags a chapter in the drawer", async ({ openBrowser, api }) => {
  const id = await threeChapters(api);
  const phone = await openBrowser({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
  const page = await phone.newPage();
  await openBook(page, id);
  await openChapters(page);
  await page.waitForTimeout(400);
  const from = (await row(page, /Cedar, /).boundingBox())!;
  const to = (await row(page, /Ash, /).boundingBox())!;
  const cdp = await phone.newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", y = 0) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: 120, y }] });
  const start = from.y + from.height / 2;
  await touch("touchStart", start);
  await page.waitForTimeout(450);
  for (let i = 1; i <= 10; i++) {
    await touch("touchMove", start + ((to.y + 8 - start) * i) / 10);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(100);
  await touch("touchEnd");
  await expect.poll(() => order(api, id)).toEqual(["Cedar", "Ash", "Birch"]);
  await expect.poll(() => shown(page)).toEqual(["Cedar", "Ash", "Birch"]);
});
