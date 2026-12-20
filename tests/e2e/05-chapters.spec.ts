import type { Page } from "@playwright/test";
import { expect, test, type Api } from "./fixtures";
import { manuscript, openBook, openChapters, row, undoIn } from "./workspace";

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

test("the new chapter shortcut adds a chapter ready to write in", async ({ page, api }) => {
  const { id } = await api.createBook("Shortcut");
  await openBook(page, id);
  await page.keyboard.press("Meta+Alt+n");
  await expect(row(page, /^Chapter 2, /)).toHaveAttribute("aria-selected", "true");
  await page.waitForTimeout(500);
  await page.keyboard.type("Straight in.");
  await expect(manuscript(page)).toHaveText("Straight in.");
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
