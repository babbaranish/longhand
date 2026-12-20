import { createHash, randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { localDay } from "@/lib/words";
import { ORIGIN } from "./env";
import { expect, test, type Api } from "./fixtures";
import { closeTab, manuscript, openBook, openTool, row, UNREACHABLE } from "./workspace";

const SERVER_ERROR = /Failed to load resource: the server responded with a status of 5\d\d/;

const view = (page: Page) => page.locator("#view");
const list = (page: Page) => view(page).getByRole("list", { name: "Outline of the book" });
/** The line of one item in the outline. */
const item = (page: Page, title: string) =>
  list(page).locator("[data-row]").filter({
    has: page.locator("[data-title]", { hasText: new RegExp(`^(Plot point: ${title}(in|for) |(Act|Part|Chapter|Scene) \\d+, ${title}$)`) }),
  });
const titleBox = (page: Page) => view(page).getByRole("textbox", { name: /^Title of / });

/** Every item as "kind-less" text with its depth, from the outline on the screen. */
const planned = (page: Page) =>
  list(page).locator("[data-row]").evaluateAll((rows) => rows.map((line) => {
    const title = line.querySelector("[data-title]")?.cloneNode(true) as HTMLElement | undefined;
    title?.querySelectorAll("span").forEach((extra) => extra.remove());
    return "  ".repeat(Number(line.ariaLevel) - 1) + (title?.textContent ?? "");
  }));
/** The chapter list, children after their parent. */
const rail = (page: Page) =>
  page.getByRole("tree", { name: "Chapters" }).getByRole("treeitem").evaluateAll((rows) =>
    rows.filter((line) => !line.dataset.row?.startsWith("section:"))
      .map((line) => "  ".repeat(Number(line.ariaLevel) - 1) + line.querySelector("[title]")?.textContent));
/** What the server holds in reading order, plot points before the text beside them, as the outline shows them. */
async function stored(api: Api, projectId: string, plots = true) {
  const tree = await api.tree(projectId);
  const inside = (parentId: string | null, depth: number): string[] => {
    const here = tree.filter((node) => node.parentId === parentId && node.section === "body").sort((a, b) => a.position - b.position);
    return [...(plots ? here.filter((node) => node.kind === "plot") : []), ...here.filter((node) => node.kind !== "plot")]
      .flatMap((node) => ["  ".repeat(depth) + node.title, ...inside(node.id, depth + 1)]);
  };
  return inside(null, 0);
}

/** The Undo of one message, also while others are on the screen. */
const undo = (page: Page, message: string) =>
  page.getByText(message, { exact: true }).locator("xpath=ancestor::*[.//button][1]").getByRole("button", { name: "Undo", exact: true });

async function openOutline(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}?view=outline`);
  await expect(view(page).getByRole("heading", { name: "Outline", exact: true })).toBeVisible();
}
async function choose(page: Page, title: string, action: string | RegExp) {
  await item(page, title).hover();
  await item(page, title).getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: action, exact: typeof action === "string" }).click();
}
async function name(page: Page, title: string) {
  await expect(titleBox(page)).toBeFocused();
  await titleBox(page).fill(title);
  await page.keyboard.press("Enter");
  await expect(item(page, title)).toBeVisible();
}

/** Act (Part-less), a part, chapters, scenes and plot points. */
async function plannedBook(api: Api, title = "Planned") {
  const { id } = await api.createBook(title);
  const [first] = await api.tree(id);
  await api.call("PATCH", `/api/nodes/${first.id}`, { title: "Prologue" });
  const act = await api.addNode(id, { kind: "act", title: "Arrival" });
  const ash = await api.addNode(id, { parentId: act.id, title: "Ash" });
  await api.addNode(id, { parentId: ash.id, kind: "scene", title: "Dawn" });
  await api.addNode(id, { parentId: ash.id, kind: "scene", title: "Noon" });
  const birch = await api.addNode(id, { parentId: act.id, title: "Birch" });
  const part = await api.addNode(id, { kind: "part", title: "North" });
  const cedar = await api.addNode(id, { parentId: part.id, title: "Cedar" });
  await api.addNode(id, { kind: "plot", parentId: ash.id, title: "The letter" });
  await api.addNode(id, { kind: "plot", title: "Who is she" });
  return { id, first, act, ash, birch, part, cedar };
}
const PLANNED = [
  "Who is she", "Prologue", "Arrival", "  Ash", "    The letter", "    Dawn", "    Noon", "  Birch", "North", "  Cedar",
];

test("plan a whole book from nothing", async ({ page, api }) => {
  const { id } = await api.createBook("From nothing");
  const [first] = await api.tree(id);
  await api.call("PATCH", `/api/nodes/${first.id}`, { deleted: true });
  await openOutline(page, id);
  await view(page).getByRole("button", { name: "Add an act" }).click();
  await name(page, "Arrival");
  await choose(page, "Arrival", "Add chapter");
  await name(page, "Ash");
  await choose(page, "Ash", "Add scene");
  await name(page, "Dawn");
  await choose(page, "Dawn", "Add scene below");
  await name(page, "Noon");
  await choose(page, "Ash", "Add plot point");
  await name(page, "The letter");
  const add = async (kind: string, title: string) => {
    await view(page).getByRole("button", { name: "Add to the outline" }).click();
    await page.getByRole("menuitem", { name: kind, exact: true }).click();
    await name(page, title);
  };
  await add("Part", "North");
  await add("Chapter", "Birch");
  await add("Plot point", "Who is she");
  await choose(page, "Ash", "Add chapter below");
  await name(page, "Cedar");
  const wanted = [
    "Who is she", "Arrival", "  Ash", "    The letter", "    Dawn", "    Noon", "  Cedar", "North", "  Birch",
  ];
  expect(await planned(page)).toEqual(wanted);
  await expect.poll(() => stored(api, id)).toEqual(wanted);
  // The chapter list beside it shows the same book without the plot points.
  expect(await rail(page)).toEqual(await stored(api, id, false));
  await page.reload();
  await expect.poll(() => planned(page)).toEqual(wanted);
});

test("rename, status, summary and notes show at once, here and in the chapter list", async ({ page, api }) => {
  const { id } = await plannedBook(api);
  await openOutline(page, id);
  await item(page, "Ash").locator("[data-title]").click();
  await name(page, "Ashes");
  await expect(row(page, /Ashes, /)).toBeVisible();
  await item(page, "Ashes").getByRole("combobox").selectOption("done");
  await expect(row(page, /Ashes, .*[Dd]one/)).toBeVisible();
  await expect(item(page, "Arrival").getByText("1 of 2 chapters done")).toBeVisible();

  await item(page, "Ashes").hover();
  await item(page, "Ashes").getByRole("button", { name: /^Summary and notes of/ }).click();
  await page.keyboard.type("She finds the letter. ");
  await view(page).getByRole("textbox", { name: /^Notes of/ }).fill("Check the date");
  await item(page, "Ashes").getByRole("button", { name: /^Summary and notes of/ }).click();
  await expect(item(page, "Ashes").getByText("She finds the letter.")).toBeVisible();

  // The other way round, from the chapter list.
  await row(page, /Birch, /).focus();
  await page.keyboard.press("F2");
  await page.getByRole("textbox", { name: "Title of Chapter 3, Birch" }).fill("Beech");
  await page.keyboard.press("Enter");
  await expect(item(page, "Beech")).toBeVisible();
  await expect.poll(async () => (await api.tree(id)).find((node) => node.title === "Ashes"))
    .toMatchObject({ status: "done", description: "She finds the letter.", notes: "Check the date" });
  await page.reload();
  await expect(item(page, "Ashes").getByText("Check the date")).toBeVisible();
});

test("duplicate, delete and undo, with everything inside", async ({ page, api }) => {
  const { id, ash } = await plannedBook(api);
  await api.write(ash.id, ["Four words of ash."]);
  await openOutline(page, id);
  await expect.poll(() => planned(page)).toEqual(PLANNED);
  await choose(page, "Ash", "Duplicate");
  const copied = [
    ...PLANNED.slice(0, 7), "  Ash (copy)", "    The letter", "    Dawn", "    Noon", ...PLANNED.slice(7),
  ];
  await expect.poll(() => planned(page)).toEqual(copied);
  await expect(view(page).getByText("8 words in the book")).toBeVisible();
  expect(await stored(api, id)).toEqual(copied);

  await choose(page, "Ash \\(copy\\)", "Delete");
  await expect.poll(() => planned(page)).toEqual(PLANNED);
  // The rest of the act goes with it and comes back with it, in its old place.
  await choose(page, "Arrival", "Delete");
  await expect.poll(() => planned(page)).toEqual(["Who is she", "Prologue", "North", "  Cedar"]);
  expect(await rail(page)).toEqual(["Prologue", "North", "  Cedar"]);
  await undo(page, 'Deleted "Arrival"').click();
  await expect.poll(() => planned(page)).toEqual(PLANNED);
  await expect.poll(() => stored(api, id)).toEqual(PLANNED);

  await choose(page, "The letter", "Delete");
  await expect(item(page, "The letter")).toHaveCount(0);
  await undo(page, 'Deleted "The letter"').click();
  await expect.poll(() => stored(api, id)).toEqual(PLANNED);
  await page.reload();
  await expect.poll(() => planned(page)).toEqual(PLANNED);
});

test("Move to puts an item anywhere it may go, and only there", async ({ page, api }) => {
  const { id } = await plannedBook(api);
  await openOutline(page, id);
  const moveTo = async (title: string, into: string | null, place: string) => {
    await choose(page, title, "Move to…");
    const dialog = page.getByRole("dialog");
    if (into) await dialog.getByLabel("Into").selectOption({ label: into });
    await dialog.getByLabel("Place").selectOption({ label: place });
    await dialog.getByRole("button", { name: "Move", exact: true }).click();
    await expect(item(page, title).locator("[data-title]")).toBeFocused();
  };
  await choose(page, "Dawn", "Move to…");
  const places = page.getByRole("dialog").getByLabel("Into").getByRole("option");
  expect((await places.allTextContents()).map((text) => text.trim())).toEqual([
    "Chapter 1, Prologue", "Chapter 2, Ash", "Chapter 3, Birch", "Chapter 4, Cedar",
  ]);
  await page.keyboard.press("Escape");
  await moveTo("Dawn", "\u2003Chapter 4, Cedar", "First");
  await moveTo("Prologue", "Act 1, Arrival", "After Chapter 2, Ash");
  await moveTo("The letter", "The whole book", "First");
  await moveTo("North", null, "First");
  await moveTo("Birch", "Top level of the book", "First");
  const wanted = [
    "The letter", "Who is she", "Birch", "North", "  Cedar", "    Dawn", "Arrival", "  Ash", "    Noon", "  Prologue",
  ];
  await expect.poll(() => planned(page)).toEqual(wanted);
  await expect.poll(() => stored(api, id)).toEqual(wanted);
  expect(await rail(page)).toEqual(await stored(api, id, false));
});

/** Drags by the item's title with a real mouse, in steps as a hand does. */
async function drag(page: Page, from: string, to: string, { sideways = 0, half = 0.5 } = {}) {
  const start = (await item(page, from).locator("[data-title]").boundingBox())!;
  const x = start.x + start.width + 40;
  await page.mouse.move(x, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, start.y + start.height / 2 + 8, { steps: 4 });
  const end = (await item(page, to).locator("[data-title]").boundingBox())!;
  await page.mouse.move(x + sideways, end.y + end.height * half, { steps: 12 });
  await page.waitForTimeout(100);
}

test("the mouse drags into and out of acts and parts", async ({ page, api }) => {
  const { id } = await plannedBook(api);
  await openOutline(page, id);
  await drag(page, "Cedar", "Birch");
  await page.mouse.up();
  await expect.poll(() => planned(page)).toEqual([
    "Who is she", "Prologue", "Arrival", "  Ash", "    The letter", "    Dawn", "    Noon", "  Cedar", "  Birch", "North",
  ]);
  // Out again, to the very end of the book, one level to the left.
  await drag(page, "Ash", "North", { sideways: -40 });
  await page.mouse.up();
  let wanted = ["Who is she", "Prologue", "Arrival", "  Cedar", "  Birch", "North", "Ash", "  The letter", "  Dawn", "  Noon"];
  await expect.poll(() => planned(page)).toEqual(wanted);
  await drag(page, "Noon", "Prologue");
  await page.mouse.up();
  await drag(page, "The letter", "Cedar");
  await page.mouse.up();
  await drag(page, "North", "Arrival");
  await page.mouse.up();
  wanted = ["Who is she", "Prologue", "  Noon", "North", "Arrival", "  Cedar", "    The letter", "  Birch", "Ash", "  Dawn"];
  await expect.poll(() => planned(page)).toEqual(wanted);
  await expect.poll(() => stored(api, id)).toEqual(wanted);
  // Escape leaves everything where it was.
  await drag(page, "Ash", "Prologue");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await planned(page)).toEqual(wanted);
});

test("the keyboard moves an item, says where it goes and keeps the focus", async ({ page, api }) => {
  const { id } = await plannedBook(api);
  await openOutline(page, id);
  const said = page.locator("[aria-live=assertive]");
  const press = async (key: string) => {
    await page.keyboard.press(key);
    await page.waitForTimeout(150);
  };
  const grip = item(page, "Cedar").getByRole("button", { name: "Move Chapter 4, Cedar" });
  await grip.focus();
  await press("Space");
  await press("ArrowUp");
  await press("ArrowUp");
  await expect(said.filter({ hasText: "Chapter 4, Cedar, will go before Birch, in Arrival." })).toHaveCount(1);
  await press("ArrowUp");
  await expect(said.filter({ hasText: "Chapter 4, Cedar, will go before Ash, in Arrival." })).toHaveCount(1);
  await press("Space");
  const wanted = ["Who is she", "Prologue", "Arrival", "  Cedar", "  Ash", "    The letter", "    Dawn", "    Noon", "  Birch", "North"];
  await expect.poll(() => stored(api, id)).toEqual(wanted);
  await expect.poll(() => planned(page)).toEqual(wanted);
  await expect(item(page, "Cedar").locator("[data-grip]")).toBeFocused();
});

/* ---- Numbers ---- */

const goalText = (page: Page, goal: string | RegExp) =>
  page.locator("#tools").getByRole("listitem").filter({ has: page.getByRole("heading", { name: goal }) });

/** Every number on the screen that counts the open chapter, read in one go. */
const numbers = (page: Page) => page.evaluate(() => {
  const number = (text: string | null | undefined, pattern: RegExp) => Number(pattern.exec(text ?? "")?.[1].replaceAll(",", "") ?? NaN);
  const line = [...document.querySelectorAll("header p")].find((p) => /in the book$/.test(p.textContent ?? ""))?.textContent;
  const rows = [...document.querySelectorAll("[role=treeitem]")];
  const named = (name: string) => (rows.find((r) => (r.getAttribute("aria-label") ?? r.textContent)?.includes(name)));
  const goal = (name: string) => [...document.querySelectorAll("#tools li")].find((li) => li.querySelector("h4")?.textContent === name)?.textContent?.slice(name.length);
  const today = document.querySelector("[aria-labelledby=goals-today]")?.textContent;
  return {
    line: number(line, /^([\d,]+) word/), lineBook: number(line, /([\d,]+) in the book/),
    chapter: number(named("Ash")?.getAttribute("aria-label") ?? named("Ash")?.textContent, /([\d,]+) words?/),
    act: number(named("Arrival")?.getAttribute("aria-label") ?? named("Arrival")?.textContent, /([\d,]+) words?/),
    railBook: number(document.querySelector("#chapters h2 + p")?.textContent, /([\d,]+) word/),
    book: number(goal("Finish the book"), /([\d,]+) of/),
    chapterGoal: number(goal("Finish Ash"), /([\d,]+) of/),
    daily: number(today, /([\d,]+) of [\d,]+ words today/),
    weekly: number(goal("Weekly goal for every book"), /([\d,]+) of/),
  };
});

async function countedBook(page: Page, api: Api) {
  await page.goto("/settings");
  const { id, first, act, ash } = await plannedBook(api, "Counted");
  await api.write(first.id, ["Three old words."]);
  await api.write(ash.id, ["Four words of ash."]);
  await api.call("PATCH", "/api/preferences", { dailyGoal: 2000 });
  const goal = (body: object) => api.call<{ id: string }>("POST", "/api/goals", body);
  await goal({ kind: "weekly", targetWords: 5000 });
  await goal({ kind: "book", projectId: id, targetWords: 50_000 });
  await goal({ kind: "chapter", projectId: id, nodeId: ash.id, targetWords: 3000 });
  return { id, first, act, ash };
}

test("every number moves with the word, before the server has it", async ({ page, api }) => {
  const { id, ash } = await countedBook(page, api);
  await openBook(page, id, ash.id);
  await openTool(page, "Goals");
  await expect(goalText(page, "Finish the book")).toBeVisible();
  const before = await numbers(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/**", async (route) => { await held; await route.continue(); });
  await page.getByRole("textbox", { name: /^Chapter 2/ }).focus();
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.press("Space");
  // Counts the frames from the key until each number has moved.
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { seen: string[] }).seen = seen;
    const read = () => (document.querySelector("header")?.textContent ?? "") + "|" + (document.querySelector("#chapters")?.textContent ?? "")
      + "|" + (document.querySelector("#tools")?.textContent ?? "");
    addEventListener("keydown", () => {
      let frames = 0;
      const look = () => {
        seen.push(read());
        if (++frames < 20) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }, { once: true, capture: true });
  });
  await page.keyboard.type("x");
  await page.waitForTimeout(500);
  const more = (by: number) => Object.fromEntries(Object.entries(before).map(([key, n]) => [key, n + by]));
  expect(await numbers(page)).toEqual(more(1));
  const frames = await page.evaluate(() => {
    const { seen } = window as unknown as { seen: string[] };
    return [0, 1, 2].map((part) => seen.findIndex((text) => text.split("|")[part] === seen.at(-1)!.split("|")[part]));
  });
  expect(Math.max(...frames)).toBeLessThanOrEqual(3);

  // The outline beside the chapter list counts the same words.
  await openTool(page, "Outline");
  await expect(item(page, "Ash").getByText("5 words")).toBeVisible();
  await expect(item(page, "Arrival").getByText("5 words")).toBeVisible();
  await expect(view(page).getByText("8 words in the book")).toBeVisible();
  expect(await numbers(page)).toEqual(more(1));
  await page.goBack();
  // So does the list from another chapter, while this one still waits for the server.
  await row(page, /Prologue, /).click();
  await expect(page.getByText("Getting the text")).toHaveCount(0);
  expect(await numbers(page)).toMatchObject({ chapter: 5, act: 5, railBook: 8, book: 8, chapterGoal: 5, daily: before.daily + 1 });
  release();
  await expect.poll(async () => (await api.tree(id)).find((node) => node.id === ash.id)?.wordCount).toBe(5);
  await expect.poll(() => numbers(page)).toMatchObject({ ...more(1), line: 3 });
});

test("a save never makes a number jump", async ({ page, api }) => {
  const { id, ash } = await countedBook(page, api);
  await openBook(page, id, ash.id);
  await openTool(page, "Goals");
  await expect(goalText(page, "Finish the book")).toBeVisible();
  await page.getByRole("textbox", { name: /^Chapter 2/ }).focus();
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.type(" five more words of it");
  await page.waitForTimeout(100);
  const seen = await page.evaluate(async () => {
    const values = new Set<string>();
    for (const end = performance.now() + 5000; performance.now() < end; await new Promise(requestAnimationFrame)) {
      const goal = [...document.querySelectorAll("#tools li")].find((li) => li.querySelector("h4")?.textContent === "Finish the book");
      values.add([document.querySelector("#chapters h2 + p")?.textContent, /[\d,]+ of/.exec(goal?.textContent ?? "")?.[0]].join(" | "));
    }
    return [...values];
  });
  expect(seen).toEqual(["12 words | 12 of"]);
  await expect.poll(async () => (await api.tree(id)).find((node) => node.id === ash.id)!.wordCount).toBe(9);
});

test("undo, redo, paste, cut and replace all count at once, and everyone agrees after the save", async ({ page, api, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { id, ash } = await countedBook(page, api);
  await openBook(page, id, ash.id);
  await openTool(page, "Goals");
  await expect(goalText(page, "Finish the book")).toBeVisible();
  const before = await numbers(page);
  const text = page.getByRole("textbox", { name: /^Chapter 2/ });
  const check = async (by: number, today = Math.max(0, by)) => {
    const wanted = Object.fromEntries(Object.entries(before).map(([key, n]) => [key, n + (key === "daily" || key === "weekly" ? today : by)]));
    await expect.poll(() => numbers(page), { timeout: 3000, intervals: [50] }).toEqual(wanted);
  };
  await page.evaluate(() => navigator.clipboard.writeText(`${"lorem ".repeat(1000)}`));
  await text.focus();
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Meta+v");
  await check(1000);
  await page.keyboard.press("Meta+z");
  await check(0, 0);
  await page.keyboard.press("Meta+Shift+z");
  await check(1000);
  await page.waitForTimeout(3000);
  await check(1000);
  const server = (await api.tree(id)).find((node) => node.id === ash.id)!.wordCount;
  expect(server).toBe(1004);
  await page.keyboard.press("Meta+a");
  await page.keyboard.press("Meta+x");
  await check(-4, 1000);
  // Saved or not, the words of today are never taken away again.
  await page.waitForTimeout(3000);
  await check(-4, 1000);
  await page.keyboard.press("Meta+z");
  await page.waitForTimeout(3000);
  const last = await numbers(page);
  expect(last).toMatchObject({ line: 1004, lineBook: 1007, chapter: 1004, act: 1004, railBook: 1007, book: 1007, chapterGoal: 1004 });

  // Replace in the whole book: every "lorem" becomes two words.
  await openTool(page, "Search");
  await page.getByRole("button", { name: "Whole book" }).click();
  await page.getByRole("searchbox").or(page.getByLabel("Find", { exact: true })).first().fill("lorem");
  await page.getByRole("button", { name: "Replace", exact: true }).click();
  await page.getByLabel("Replace with").fill("lorem ipsum");
  await page.getByRole("button", { name: /^Replace 1,?000 in 1 chapter/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Replace 1,?000 in 1 chapter/ }).click();
  await expect(page.getByText(/^Replaced 1,?000 in 1 chapter/)).toBeVisible();
  const counts = { line: 2004, lineBook: 2007, chapter: 2004, act: 2004, railBook: 2007 };
  await expect.poll(() => numbers(page)).toMatchObject(counts);

  // The same text gives the same number everywhere: goals, versions, server, library and after a reload.
  await openTool(page, "Goals");
  const all = { ...counts, book: 2007, chapterGoal: 2004 };
  await expect.poll(() => numbers(page)).toMatchObject(all);
  await page.reload();
  await expect(goalText(page, "Finish the book")).toBeVisible();
  await expect.poll(() => numbers(page)).toMatchObject(all);
  const after = await numbers(page);
  const stats = await api.call<{ today: number; week: number }>("GET", `/api/stats?today=${dayAt(0)}`);
  expect([after.daily, after.weekly]).toEqual([stats.today, stats.week]);
  expect((await api.tree(id)).find((node) => node.id === ash.id)!.wordCount).toBe(2004);
  await openTool(page, "Versions");
  await page.getByLabel("Name this version").fill("Counted");
  await page.getByRole("button", { name: "Save this version" }).click();
  await expect(page.locator("#tools").getByRole("button", { name: /^Counted.*2,004 words/ })).toBeVisible();
  await page.goto("/");
  await expect(page.getByText(/2,007/).first()).toBeVisible();
});

test("words in another draft count for today, not for the chapter or the book", async ({ page, api }) => {
  const { id, ash } = await countedBook(page, api);
  const draft = await api.call<{ id: string }>("POST", `/api/nodes/${ash.id}/drafts`, { name: "Second try" });
  await openBook(page, id, ash.id);
  await openTool(page, "Goals");
  await expect(goalText(page, "Finish the book")).toBeVisible();
  const before = await numbers(page);
  await page.goto(`/projects/${id}?node=${ash.id}&draft=${draft.id}`);
  await expect(manuscript(page)).toHaveText("");
  await manuscript(page).focus();
  await page.keyboard.type("six words that are not there");
  const wanted = { ...before, line: 6, daily: before.daily + 6, weekly: before.weekly + 6 };
  await expect.poll(() => numbers(page), { timeout: 2000 }).toEqual(wanted);
  await expect.poll(() => api.text(draft.id)).toBe("six words that are not there");
  await page.waitForTimeout(1500);
  expect(await numbers(page)).toEqual(wanted);
  await openTool(page, "Outline");
  await expect(item(page, "Ash").getByText("4 words")).toBeVisible();
});

/* ---- Finding the way, losing nothing ---- */

const summaryOf = (page: Page) => view(page).getByRole("textbox", { name: /^Summary of/ });
async function openSummary(page: Page, title: string) {
  await item(page, title).hover();
  await item(page, title).getByRole("button", { name: /^Summary and notes of/ }).click();
  await expect(summaryOf(page)).toBeFocused();
}
const onServer = async (api: Api, projectId: string, title: string) => (await api.tree(projectId)).find((node) => node.title === title);

test("collapsing is kept, the status filter finds items, and Back returns to the outline", async ({ page, api }) => {
  const { id, ash, birch } = await plannedBook(api);
  await api.call("PATCH", `/api/nodes/${birch.id}`, { status: "revising" });
  await api.write(ash.id, ["Ash text."]);
  await openOutline(page, id);
  await item(page, "Ash").getByRole("button", { name: /^Contents of/ }).click();
  await item(page, "North").getByRole("button", { name: /^Contents of/ }).click();
  const folded = ["Who is she", "Prologue", "Arrival", "  Ash", "  Birch", "North"];
  expect(await planned(page)).toEqual(folded);
  await page.reload();
  await expect.poll(() => planned(page)).toEqual(folded);

  const filter = view(page).getByRole("combobox", { name: "Show items by status" });
  await filter.selectOption("revising");
  expect(await planned(page)).toEqual(["Arrival", "  Birch"]);
  await filter.selectOption("done");
  await expect(view(page).getByText("Nothing is marked Done.")).toBeVisible();
  await filter.selectOption("");
  expect(await planned(page)).toEqual(folded);

  await item(page, "Ash").hover();
  await item(page, "Ash").getByRole("button", { name: "Open Chapter 2, Ash" }).click();
  await expect(page.getByRole("textbox", { name: "Chapter 2, Ash" })).toHaveText("Ash text.");
  await page.goBack();
  await expect.poll(() => planned(page)).toEqual(folded);
  await view(page).getByRole("button", { name: "Expand all" }).click();
  expect(await planned(page)).toEqual(PLANNED);
  await view(page).getByRole("button", { name: "Back to the text" }).click();
  await expect(page.locator("#page")).toBeVisible();
});

for (const reopened of ["outline", "book"] as const) {
  test(`a summary typed right before the tab closes is there when only the ${reopened} is opened again`, async ({ page, api, context, allowed }) => {
    allowed.push(UNREACHABLE);
    const { id } = await plannedBook(api);
    await openOutline(page, id);
    await openSummary(page, "Ash");
    await page.keyboard.type("Typed and gone.");
    // Nothing gets out, as when the laptop closes at that moment.
    await page.context().setOffline(true);
    await closeTab(page);
    await context.setOffline(false);
    const again = await context.newPage();
    if (reopened === "outline") await openOutline(again, id);
    else await openBook(again, id);
    await expect.poll(async () => (await onServer(api, id, "Ash"))?.description).toBe("Typed and gone.");
    if (reopened === "outline") await expect(item(again, "Ash").getByText("Typed and gone.")).toBeVisible();
  });
}

test("a server error keeps the words, says so, and Retry saves them", async ({ page, api, allowed }) => {
  allowed.push(SERVER_ERROR);
  const { id, ash } = await plannedBook(api);
  await openOutline(page, id);
  let broken = true;
  await page.route("**/api/nodes/**", (route) => (broken && route.request().method() !== "GET"
    ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "internal", message: "Something went wrong. Try again." } }) })
    : route.continue()));
  await openSummary(page, "Ash");
  await page.keyboard.type("Not lost.");
  await expect(view(page).getByText("Save failed", { exact: true })).toBeVisible();
  await expect(summaryOf(page)).toHaveValue("Not lost.");
  await choose(page, "Birch", "Delete");
  await expect(page.getByRole("alert").filter({ hasText: '"Birch" was not deleted.' })).toBeVisible();
  await expect(item(page, "Birch")).toBeVisible();
  broken = false;
  await view(page).getByRole("button", { name: "Retry" }).click();
  await expect.poll(async () => (await api.tree(id)).find((node) => node.id === ash.id)?.description).toBe("Not lost.");
  await expect(view(page).getByText(/^Saved automatically/).filter({ visible: true }).first()).toBeVisible();
  // Retry also sends the delete that failed.
  await expect(item(page, "Birch")).toHaveCount(0);
});

test("two windows on one outline: nobody's summary is lost, and moves do not undo each other", async ({ page, api, context, allowed }) => {
  allowed.push(/status of (404|409)/);
  const { id } = await plannedBook(api);
  const other = await context.newPage();
  await openOutline(page, id);
  await openOutline(other, id);
  await openSummary(page, "Ash");
  await page.keyboard.type("From the first window.");
  await expect.poll(async () => (await onServer(api, id, "Ash"))?.description).toBe("From the first window.");
  await other.bringToFront();
  await openSummary(other, "Ash");
  await other.keyboard.type("From the second window.");
  await expect(other.getByText("This was changed on another device.")).toBeVisible();
  // The words being typed stay under the cursor, and the other window's are shown below them.
  await expect(summaryOf(other)).toHaveValue("From the second window.");
  await expect(view(other).getByRole("alert").getByText("From the first window.")).toBeVisible();
  await other.waitForTimeout(6000);
  expect((await onServer(api, id, "Ash"))?.description).toBe("From the first window.");
  await other.getByRole("button", { name: "Keep my text" }).click();
  await expect.poll(async () => (await onServer(api, id, "Ash"))?.description).toBe("From the second window.");
  await expect(other.getByText("This was changed on another device.")).toHaveCount(0);

  // One window deletes what the other one moves.
  await choose(other, "Birch", "Delete");
  await expect(item(other, "Birch")).toHaveCount(0);
  await expect.poll(async () => (await onServer(api, id, "Birch"))).toBeUndefined();
  await page.bringToFront();
  await choose(page, "Birch", "Move to…");
  await page.getByRole("dialog").getByLabel("Into").selectOption({ label: "Top level of the book" });
  await page.getByRole("dialog").getByRole("button", { name: "Move", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: '"Birch" was not moved.' })).toBeVisible();
  await expect(item(page, "Birch")).toHaveCount(0);
  await expect(page.getByText("Save failed", { exact: true })).toHaveCount(0);
});

/* ---- Fingers, small screens and big books ---- */

const PHONE = { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };

/** A finger through the browser's own input, so that scrolling, long press and cancelling are real. */
async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  let at = { x: 0, y: 0 };
  const send = (type: "touchStart" | "touchMove" | "touchEnd") =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [at] });
  return {
    async down(x: number, y: number) { at = { x, y }; await send("touchStart"); },
    async move(x: number, y: number, steps = 10) {
      const from = at;
      for (let i = 1; i <= steps; i++) {
        at = { x: from.x + ((x - from.x) * i) / steps, y: from.y + ((y - from.y) * i) / steps };
        await send("touchMove");
        await page.waitForTimeout(16);
      }
    },
    up: () => send("touchEnd"),
  };
}
const middle = async (line: Locator) => {
  const box = (await line.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, ...{ left: box.x, height: box.height } };
};

/** 300 items: 10 acts of 9 chapters, two of those with a scene in each act. */
async function bigBook(api: Api) {
  const { id } = await api.createBook("Three hundred");
  const [first] = await api.tree(id);
  await api.call("PATCH", `/api/nodes/${first.id}`, { title: "Opening" });
  for (let a = 1; a <= 10; a++) {
    const act = await api.addNode(id, { kind: "act", title: `Act ${a}` });
    for (let c = 1; c <= 9; c++) {
      const chapter = await api.addNode(id, { parentId: act.id, title: `C${a}-${c}` });
      await api.addNode(id, { kind: "scene", parentId: chapter.id, title: `S${a}-${c}` });
      await api.addNode(id, { kind: "plot", parentId: chapter.id, title: `P${a}-${c}` });
    }
    await api.addNode(id, { kind: "plot", parentId: act.id, title: `P${a}` });
    await api.addNode(id, { kind: "plot", title: `Whole ${a}` });
  }
  return id;
}

test("300 items: the mouse and the keyboard reach the far end, and typing stays quick", async ({ page, api }) => {
  test.setTimeout(180_000);
  const id = await bigBook(api);
  await openOutline(page, id);
  expect(await list(page).locator("[data-row]").count()).toBe(301);

  const start = await middle(item(page, "Opening").locator("[data-title]"));
  await page.mouse.move(start.x + 200, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 200, start.y + 20, { steps: 4 });
  await page.mouse.move(start.x + 200, 880, { steps: 10 });
  await expect.poll(() => view(page).evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight), { timeout: 60_000 }).toBeLessThan(5);
  const end = await middle(item(page, "C10-9").locator("[data-title]"));
  await page.mouse.move(start.x + 200, end.y, { steps: 6 });
  await page.waitForTimeout(300);
  await page.mouse.up();
  await expect.poll(async () => (await onServer(api, id, "Opening"))?.position).toBe(10);
  expect((await planned(page)).slice(-2)).toEqual(["    S10-9", "Opening"]);
  expect((await rail(page)).at(-1)).toBe("Opening");

  // One by one with the keyboard, past the edge of the window.
  await view(page).evaluate((el) => el.scrollTo(0, 0));
  await item(page, "C1-1").locator("[data-grip]").focus();
  await page.keyboard.press("Space");
  await page.waitForTimeout(200);
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(60);
  }
  await page.waitForTimeout(500);
  await expect(page.locator("[aria-live=assertive]").filter({ hasText: /^Chapter 1, C1-1, will go before C4-\d, in Act 4\.$/ })).toHaveCount(1);
  await page.keyboard.press("Space");
  await expect(item(page, "C1-1").locator("[data-grip]")).toBeFocused();
  await expect(item(page, "C1-1")).toBeInViewport();

  await openSummary(page, "S3-3");
  const slow = await page.evaluate(async () => {
    const field = document.activeElement as HTMLTextAreaElement;
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    const times: number[] = [];
    for (let i = 0; i < 30; i++) {
      const at = performance.now();
      set.call(field, `${field.value}a`);
      field.dispatchEvent(new Event("input", { bubbles: true }));
      times.push(performance.now() - at);
      await new Promise(requestAnimationFrame);
    }
    return times.sort((a, b) => b - a).slice(0, 3);
  });
  expect(slow[0]).toBeLessThan(50);
});

test("a finger drags after a long press, scrolls otherwise, and reaches the far end", async ({ openBrowser, api }) => {
  test.setTimeout(120_000);
  const { id } = await plannedBook(api);
  const page = await (await openBrowser(PHONE)).newPage();
  await openOutline(page, id);
  const touch = await finger(page);
  await item(page, "North").scrollIntoViewIfNeeded();
  await item(page, "Cedar").evaluate((el) => el.scrollIntoView({ block: "end" }));
  const from = await middle(item(page, "Cedar").locator("[data-title]"));
  const to = await middle(item(page, "Birch").locator("[data-title]"));
  await touch.down(from.x, from.y);
  await page.waitForTimeout(450);
  await touch.move(from.x, to.y - 10);
  await page.waitForTimeout(200);
  await touch.up();
  await expect.poll(() => stored(api, id)).toEqual([
    "Who is she", "Prologue", "Arrival", "  Ash", "    The letter", "    Dawn", "    Noon", "  Cedar", "  Birch", "North",
  ]);
  // A swipe only scrolls.
  const before = await stored(api, id);
  await touch.down(180, 600);
  await touch.move(180, 250, 8);
  await touch.up();
  await page.waitForTimeout(500);
  expect(await view(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(200);
  expect(await stored(api, id)).toEqual(before);

  const big = await bigBook(api);
  await openOutline(page, big);
  await item(page, "Opening").evaluate((el) => el.scrollIntoView({ block: "center" }));
  const opening = await middle(item(page, "Opening").locator("[data-title]"));
  const box = (await view(page).boundingBox())!;
  await touch.down(opening.x, opening.y);
  await page.waitForTimeout(450);
  await touch.move(opening.x, box.y + box.height - 12, 20);
  await expect.poll(() => view(page).evaluate((el) => el.scrollTop), { timeout: 30_000 }).toBeGreaterThan(5000);
  await touch.up();
  await expect.poll(async () => (await onServer(api, big, "Opening"))?.position).toBeGreaterThan(0);
});

test("the outline fits a phone, upright and on its side", async ({ openBrowser, api }) => {
  const { id } = await plannedBook(api);
  for (const viewport of [{ width: 375, height: 812 }, { width: 812, height: 375 }, { width: 320, height: 568 }]) {
    const page = await (await openBrowser({ ...PHONE, viewport })).newPage();
    await openBook(page, id);
    await openTool(page, "Outline");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    expect(await view(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    const small = await view(page).locator("button:visible, select:visible").evaluateAll((all) => all
      .map((el) => ({ name: el.getAttribute("aria-label") ?? el.textContent, height: el.getBoundingClientRect().height, width: el.getBoundingClientRect().width }))
      .filter(({ height, width }) => height < 43.5 || width < 43.5));
    expect(small).toEqual([]);
    await item(page, "Ash").getByRole("button", { name: /^Summary and notes of/ }).tap();
    await summaryOf(page).fill("By thumb.");
    await page.goBack();
    await expect(page.locator("#page")).toBeVisible();
    await expect.poll(async () => (await onServer(api, id, "Ash"))?.description).toBe("By thumb.");
    await api.call("PATCH", `/api/nodes/${(await onServer(api, id, "Ash"))!.id}`, { description: "" });
    await page.close();
  }
});

/* ---- Goals ---- */

const goals = (page: Page) => page.locator("#tools, dialog[open]").filter({ has: page.getByRole("heading", { name: "Goals", level: 2 }) });
const goalLine = (page: Page, title: string) =>
  goals(page).getByRole("listitem").filter({ has: page.getByRole("heading", { name: title, exact: true }) });

async function addGoal(page: Page, kind: string, fill: (dialog: Locator) => Promise<unknown>) {
  await goals(page).getByRole("button", { name: "Add goal" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a goal" });
  await dialog.getByLabel("Goal", { exact: true }).selectOption({ label: kind });
  await fill(dialog);
  await dialog.getByRole("button", { name: "Add goal" }).click();
  await expect(dialog).toHaveCount(0);
}
const dayAt = (n: number) => localDay(new Date(Date.now() + n * 86_400_000));

test("all six kinds of goal: add, edit, pause, resume, complete, reopen, delete and undo", async ({ page, api }) => {
  const { id, ash } = await plannedBook(api);
  await openBook(page, id);
  await openTool(page, "Goals");
  await goals(page).getByRole("button", { name: "More for Daily goal for every book" }).click();
  await page.getByRole("menuitem", { name: "Turn off" }).click();
  await expect(goals(page).getByRole("button", { name: "Set a daily goal" })).toBeVisible();
  await addGoal(page, "Words every day", (dialog) => dialog.getByLabel(/^Words/).fill("500"));
  await expect(goals(page).getByText(/of 500 words today/)).toBeVisible();
  await addGoal(page, "Words every week", (dialog) => dialog.getByLabel(/^Words/).fill("3,000"));
  await addGoal(page, "Words every month", async (dialog) => {
    await dialog.getByLabel("Count words in").selectOption("book");
    await dialog.getByLabel(/^Words/).fill("12000");
  });
  await addGoal(page, "Finish a chapter or scene", async (dialog) => {
    await dialog.getByLabel(/^Chapter or scene/).selectOption({ label: "Ash" });
    await dialog.getByLabel("Due date").fill(dayAt(9));
  });
  await addGoal(page, "Finish the book", async (dialog) => {
    await dialog.getByLabel("Words").fill("80000");
    await dialog.getByLabel("Due date").fill(dayAt(99));
  });
  await addGoal(page, "A milestone of your own", async (dialog) => {
    await dialog.getByRole("textbox", { name: /^Name/ }).fill("Send to Priya");
  });
  for (const title of ["Weekly goal for every book", "Monthly goal for this book", "Finish Ash", "Finish the book", "Send to Priya"]) {
    await expect(goalLine(page, title)).toBeVisible();
  }
  await expect(goalLine(page, "Finish the book").getByText("About 800 words a day to finish in time.")).toBeVisible();

  // Marking the chapter as done completes its goal, from the outline.
  await expect(goalLine(page, "Finish Ash").getByText("Reached when the chapter is marked as done.")).toBeVisible();
  await openTool(page, "Outline");
  await item(page, "Ash").getByRole("combobox").selectOption("done");
  await expect(goalLine(page, "Finish Ash").getByText("The chapter is marked as done.")).toBeVisible();
  await expect(goalLine(page, "Finish Ash").getByText(/^Reached, due/)).toBeVisible();
  await expect(goalLine(page, "Finish the book").getByText("1 of 4 chapters done")).toBeVisible();

  const more = async (title: string, action: string) => {
    await goalLine(page, title).getByRole("button", { name: `More for ${title}` }).click();
    await page.getByRole("menuitem", { name: action, exact: true }).click();
  };
  await more("Weekly goal for every book", "Edit");
  await page.getByRole("dialog", { name: "Edit goal" }).getByLabel(/^Words/).fill("4000");
  await page.getByRole("dialog").getByRole("button", { name: "Save goal" }).click();
  await expect(goalLine(page, "Weekly goal for every book").getByText(/of 4,000 words/)).toBeVisible();

  const opened = async (label: string) => {
    const fold = goals(page).getByText(new RegExp(`^${label} \\(`));
    if (await fold.locator("xpath=..").getAttribute("open") === null) await fold.click();
  };
  await goalLine(page, "Send to Priya").getByRole("button", { name: "Pause" }).click();
  await opened("Paused");
  await goalLine(page, "Send to Priya").getByRole("button", { name: "Resume" }).click();
  await goalLine(page, "Send to Priya").getByRole("button", { name: "Complete" }).click();
  await opened("Completed");
  await goalLine(page, "Send to Priya").getByRole("button", { name: "Reopen" }).click();
  await expect(goalLine(page, "Send to Priya").getByText("In progress")).toBeVisible();
  await more("Send to Priya", "Delete");
  await expect(goalLine(page, "Send to Priya")).toHaveCount(0);
  await undo(page, "Goal deleted").last().click();
  await expect(goalLine(page, "Send to Priya")).toBeVisible();
  await more("Finish the book", "Delete");
  await expect.poll(async () => (await api.call<{ targetWords: number | null }>("GET", `/api/projects/${id}`)).targetWords).toBeNull();
  await undo(page, "Goal deleted").last().click();
  await expect(goalLine(page, "Finish the book").getByText(/of 80,000 words/)).toBeVisible();

  await page.reload();
  await expect(goalLine(page, "Finish the book").getByText(/of 80,000 words/)).toBeVisible();
  await expect(goalLine(page, "Weekly goal for every book").getByText(/of 4,000 words/)).toBeVisible();
  await expect(goalLine(page, "Finish Ash").getByText("The chapter is marked as done.")).toBeVisible();

  // The same daily goal in the settings.
  await page.goto("/settings");
  const field = page.getByLabel("Words a day");
  await expect(field).toHaveValue("500");
  await field.fill("750");
  await field.press("Enter");
  await page.getByRole("switch", { name: "Pause the daily goal" }).click();
  await expect.poll(() => api.call("GET", "/api/preferences")).toMatchObject({ dailyGoal: 750, dailyGoalPaused: true });
  await openBook(page, id, ash.id);
  await expect(goals(page).getByText("Your daily goal is paused.")).toBeVisible();
  await goals(page).getByRole("button", { name: "Resume daily goal" }).click();
  await expect(goals(page).getByText(/of 750 words today/)).toBeVisible();
});

test("goals go overdue, and midnight starts a new day while the book is open", async ({ page, api }) => {
  const { id, ash } = await plannedBook(api);
  await api.write(ash.id, ["Four words of ash."]);
  await api.call("PATCH", "/api/preferences", { dailyGoal: 5 });
  await api.call("POST", "/api/goals", { kind: "daily", projectId: id, targetWords: 5 });
  await api.call("POST", "/api/goals", { kind: "milestone", projectId: id, title: "Due today", dueOn: dayAt(0) });
  const late = new Date();
  late.setHours(23, 58, 30, 0);
  await page.clock.install({ time: late });
  await openBook(page, id, ash.id);
  await openTool(page, "Goals");
  const ours = goalLine(page, "Daily goal for this book");
  await expect(ours.getByText("4 of 5 words, 1 left")).toBeVisible();
  await expect(goalLine(page, "Due today").getByText(/^In progress, due/)).toBeVisible();
  await page.getByRole("textbox", { name: "Chapter 2, Ash" }).focus();
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.type(" Late words");
  await expect(ours.getByText("6 of 5 words")).toBeVisible();
  await expect(ours.getByText("Done for today")).toBeVisible();
  await page.clock.runFor(5_000);
  await expect.poll(() => api.text(ash.id)).toContain("Late words");

  await page.clock.runFor(150_000);
  await expect(ours.getByText("0 of 5 words, 5 left")).toBeVisible();
  await expect(goalLine(page, "Due today").getByText(/^Overdue, it was due/)).toBeVisible();
  await page.getByRole("textbox", { name: "Chapter 2, Ash" }).focus();
  await page.keyboard.type(" Early");
  await expect(ours.getByText("1 of 5 words, 4 left")).toBeVisible();
  await page.clock.runFor(15_000);
  await expect.poll(() => api.text(ash.id)).toContain("Early");
  await expect(ours.getByText("1 of 5 words, 4 left")).toBeVisible();
  const stats = await api.call<{ today: number; days: { words: number }[] }>("GET", `/api/stats?projectId=${id}&today=${dayAt(1)}&days=2`);
  expect(stats.days.map((day) => day.words)).toEqual([6, 1]);
});

/** A book with words on the given days, brought in through the app's own backup file. */
async function bookWithDays(page: Page, api: Api, days: { day: string; added: number }[]) {
  const { id } = await api.createBook("Written before");
  const bytes = await (await page.request.get(`/api/projects/${id}/backup`)).body();
  const files = unzipSync(new Uint8Array(bytes));
  const fresh = randomUUID();
  const renamed = Object.fromEntries(Object.entries(files).map(([name, data]) => [name.replace(id, fresh), data]));
  const path = `books/${fresh}/book.json`;
  const book = JSON.parse(strFromU8(renamed[path]));
  book.project.id = fresh;
  book.writingDays = days.map((day) => ({ ...day, removed: 0 }));
  renamed[path] = strToU8(JSON.stringify(book));
  const manifest = JSON.parse(strFromU8(renamed["manifest.json"]));
  manifest.entries = Object.fromEntries(Object.entries(renamed).filter(([name]) => name !== "manifest.json")
    .map(([name, data]) => [name, { bytes: data.length, sha256: createHash("sha256").update(data).digest("hex") }]));
  renamed["manifest.json"] = strToU8(JSON.stringify(manifest));
  const file = Buffer.from(zipSync(renamed));
  const { id: upload } = await api.call<{ id: string }>("POST", "/api/imports", { bytes: file.length });
  await page.request.put(`/api/imports/${upload}?offset=0`, { data: file, headers: { origin: ORIGIN } });
  const { projectIds } = await api.call<{ projectIds: string[] }>("POST", `/api/imports/${upload}/confirm`, {
    books: [{ sourceId: fresh, mode: "copy" }], looseEntries: false,
  });
  return projectIds[0];
}

test("the streak, 14 days, 12 weeks and 12 months count what was written", async ({ page, api }) => {
  const today = dayAt(0);
  // Five days in a row, a gap, then one day a month for a year.
  const days = [-1, -2, -3, -4, -5, -8, ...Array.from({ length: 12 }, (_, i) => -20 - i * 30)].map((n, i) => ({ day: dayAt(n), added: 100 + i }));
  const id = await bookWithDays(page, api, days);
  type Stats = { streak: number; week: number; month: number; days: { day: string; words: number }[] };
  const own = await api.call<Stats>("GET", `/api/stats?projectId=${id}&today=${today}&days=366`);
  expect(own.streak).toBe(5);
  expect(own.days.filter((day) => day.words).length).toBe(days.filter(({ day }) => day >= own.days[0].day).length);

  await openBook(page, id);
  await openTool(page, "Goals");
  const all = () => api.call<Stats>("GET", `/api/stats?today=${today}&days=366`);
  const { streak, days: written } = await all();
  await expect(goals(page).getByText(`You have written ${streak} days in a row.`)).toBeVisible();
  const table = goals(page).getByRole("table", { name: /^Words written in every book/ });
  const column = () => table.getByRole("cell").allTextContents().then((cells) => cells.map((cell) => Number(cell.replaceAll(",", ""))));
  expect(await column()).toEqual(written.slice(-14).map((day) => day.words));
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const monday = new Date(`${today}T12:00:00`);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) - 11 * 7);
  await goals(page).getByRole("button", { name: "12 weeks" }).click();
  const weeks = await column();
  expect(weeks).toHaveLength(12);
  expect(sum(weeks)).toBe(sum(written.filter(({ day }) => day >= localDay(monday)).map((day) => day.words)));
  await goals(page).getByRole("button", { name: "12 weeks" }).scrollIntoViewIfNeeded();
  await goals(page).getByRole("button", { name: "12 months" }).click();
  const months = await column();
  expect(months).toHaveLength(12);
  const last = written.filter(({ day }) => day.slice(0, 7) === today.slice(0, 7)).map((day) => day.words);
  expect(months.at(-1)).toBe(sum(last));

  // The first word of the day makes the row of days longer at once, before it is saved.
  if (!written.at(-1)!.words) {
    await manuscript(page).focus();
    await page.keyboard.type("One");
    await expect(goals(page).getByText(`You have written ${streak + 1} days in a row.`)).toBeVisible();
  }
});

test("a due date is never in the past or half filled, and the form is big enough for a thumb", async ({ openBrowser, api }) => {
  const { id } = await plannedBook(api);
  const page = await (await openBrowser(PHONE)).newPage();
  await openBook(page, id);
  await openTool(page, "Goals");
  await goals(page).getByRole("button", { name: "Add goal" }).tap();
  const dialog = page.getByRole("dialog", { name: "Add a goal" });
  await dialog.getByLabel("Goal", { exact: true }).selectOption({ label: "A milestone of your own" });
  await page.waitForTimeout(300);
  const sizes = await dialog.locator("input, select, button").evaluateAll((all) => all.map((el) =>
    [el.getAttribute("name") ?? el.textContent, Math.round(el.getBoundingClientRect().height), el.matches("input, select") ? parseFloat(getComputedStyle(el).fontSize) : 16] as const));
  expect(sizes.filter(([, height, font]) => height < 44 || font < 16)).toEqual([]);

  const add = dialog.getByRole("button", { name: "Add goal" });
  const due = dialog.getByLabel("Due date");
  await dialog.getByRole("textbox", { name: /^Name/ }).fill("Send it");
  await dialog.getByLabel(/^Words/).fill("12-");
  await add.click();
  await expect(dialog.getByText("Use a number.")).toBeVisible();
  await dialog.getByLabel(/^Words/).fill("");
  await due.fill(dayAt(-1));
  await add.click();
  await expect(dialog.getByText("Choose today or a later day.")).toBeVisible();
  // Only the month is there.
  await due.fill("");
  await due.focus();
  await page.keyboard.type("12");
  await add.click();
  await expect(dialog.getByText("Choose a full date, or clear it.")).toBeVisible();
  expect(await api.call<unknown[]>("GET", `/api/goals?projectId=${id}`)).toEqual([]);
  await due.fill(dayAt(0));
  await add.click();
  await expect(dialog).toHaveCount(0);
  await expect(goalLine(page, "Send it")).toBeVisible();

  // The server says the same to anyone who goes around the form.
  await expect(api.call("POST", `/api/goals?today=${dayAt(0)}`, { kind: "milestone", projectId: id, title: "Late", dueOn: dayAt(-1) }))
    .rejects.toThrow("Choose today or a later day.");
  // A goal whose day has passed since can still be edited, with the day as it is.
  await api.call("POST", `/api/goals?today=${dayAt(-2)}`, { kind: "milestone", projectId: id, title: "Old one", dueOn: dayAt(-2) });
  await page.reload();
  await openTool(page, "Goals");
  await expect(goalLine(page, "Old one").getByText(/^Overdue/)).toBeVisible();
  await goalLine(page, "Old one").getByRole("button", { name: "More for Old one" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit goal" });
  await edit.getByRole("textbox", { name: /^Name/ }).fill("Old but not gone");
  await edit.getByRole("button", { name: "Save goal" }).click();
  await expect(goalLine(page, "Old but not gone").getByText(/^Overdue/)).toBeVisible();
});

const closing: [string, (page: Page, over: Locator) => Promise<unknown>][] = [
  ["Cancel", (_, over) => over.getByRole("button", { name: "Cancel" }).click()],
  ["Escape", (page) => page.keyboard.press("Escape")],
  ["Back", (page) => page.evaluate(() => history.back())],
];
for (const width of [375, 768]) {
  for (const [what, way] of [
    ["form", "Cancel"], ["form", "Escape"], ["question", "Cancel"],
    ["form", "Back"], ["menu", "Escape"], ["menu", "Back"], ["question", "Escape"], ["question", "Back"],
  ]) {
    test(`a ${what} over a drawer, closed with ${way}, leaves the drawer open at ${width}`, async ({ openBrowser, api }) => {
      const { id, ash } = await plannedBook(api);
      await api.write(ash.id, ["The tide was out."]);
      await api.call("POST", "/api/goals", { kind: "milestone", projectId: id, title: "Send it" });
      const page = await (await openBrowser({ ...PHONE, viewport: { width, height: 812 } })).newPage();
      await openBook(page, id);
      const name = what === "question" ? "Search" : "Goals";
      await openTool(page, name);
      const drawer = page.locator("#tools, dialog[open]").filter({ has: page.getByRole("heading", { name, level: 2 }) });
      let over = page.getByRole("dialog", { name: "Add a goal" });
      if (what === "form") await drawer.getByRole("button", { name: "Add goal" }).click();
      else if (what === "menu") {
        over = page.getByRole("menu");
        await drawer.getByRole("button", { name: "More for Send it" }).click();
      } else {
        over = page.getByRole("dialog", { name: "Replace in chapters" });
        await drawer.getByRole("button", { name: "Whole book" }).click();
        await drawer.getByRole("searchbox").or(drawer.getByLabel("Find", { exact: true })).first().fill("tide");
        await drawer.getByRole("button", { name: "Replace", exact: true }).click();
        await drawer.getByRole("button", { name: "Replace 1 in 1 chapter" }).click();
      }
      await expect(over).toBeVisible();
      await closing.find(([one]) => one === way)![1](page, over);
      await expect(over).toBeHidden();
      await page.waitForTimeout(300);
      await expect(drawer).toBeVisible();
    });
  }
}
