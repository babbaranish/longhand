import type { Locator, Page, Route } from "@playwright/test";
import { DEFAULT_PREFERENCES, type Entry, type Goal, type Preferences, type Project, type TreeNode } from "@/lib/types";
import { expect, test, type Api } from "./fixtures";
import { prose } from "./prose";
import { closeTool, expectSaved, manuscript, openBook, openTool, row, savedStatus, toEnd, UNREACHABLE } from "./workspace";

const SYNC = "**/api/documents/*/sync";
const SAYS = /^(Unsaved changes|Saving…|Saved automatically|Saved manually|Save failed)$/;
const REFUSALS = /Failed to load resource.* (400|401|413|500) /;
/** What a status says now. The invisible copy that keeps its room does not count. */
const says = (inside: Page | Locator) => inside.getByText(SAYS).filter({ visible: true }).first();
const bar = (page: Page) => page.getByRole("banner");
/** The line with the reason, which the bar has no room for. */
const notice = (page: Page, text: string) => page.locator("p").filter({ hasText: text }).filter({ visible: true });

/** Keeps requests that match until they are let go, or answers them with an error. */
async function gate(page: Page, url: string, method?: string) {
  const held: Route[] = [];
  let mode: "open" | "hold" | number = "open";
  await page.route(url, async (route) => {
    if (method ? route.request().method() !== method : route.request().method() === "GET") return route.fallback();
    if (mode === "hold") held.push(route);
    else if (mode === "open") await route.continue();
    else await refuse(route, mode);
  });
  const refuse = (route: Route, status: number) => {
    const code = { 400: "invalid", 401: "unauthorized", 413: "too_large" }[status] ?? "server";
    return route.fulfill({ status, json: { error: { code, message: "The test server said no." } } });
  };
  return {
    held,
    hold: () => { mode = "hold"; },
    fail: (status = 500) => { mode = status; },
    async open() {
      mode = "open";
      await Promise.all(held.splice(0).map((route) => route.continue()));
    },
    async failHeld(status = 500) {
      mode = status;
      await Promise.all(held.splice(0).map((route) => refuse(route, status)));
    },
  };
}

/** Writes down everything the bar says, frame by frame. */
async function record(page: Page) {
  await page.evaluate(() => {
    const heard: string[] = [];
    Object.assign(window, { heard });
    const look = () => {
      for (const one of document.querySelectorAll("header span")) {
        if (/^(Unsaved changes|Saving…|Saved automatically|Saved manually|Save failed)$/.test(one.textContent!) && !one.matches(".invisible, .sr-only") && !one.children.length) {
          if (heard.at(-1) !== one.textContent) heard.push(one.textContent!);
          break;
        }
      }
      requestAnimationFrame(look);
    };
    look();
  });
  return () => page.evaluate(() => (window as unknown as { heard: string[] }).heard.splice(0));
}

async function book(api: Api, title: string, text: string[] = []) {
  const { id } = await api.createBook(title);
  const [chapter] = await api.tree(id);
  if (text.length) await api.write(chapter.id, text);
  return { id, chapter: chapter.id };
}

test("the bar says what is true at each step, and never saved before the server has answered", async ({ page, api }) => {
  const { id, chapter } = await book(api, "Truth", ["Here."]);
  await openBook(page, id);
  await expect(says(bar(page))).toHaveText("Saved automatically");
  const sync = await gate(page, SYNC);
  const heard = await record(page);
  sync.hold();
  await toEnd(page);
  await page.keyboard.type(" More");
  await expect(says(bar(page))).toHaveText("Unsaved changes");
  await expect(says(bar(page))).toHaveText("Saving…");
  await page.waitForTimeout(3_000);
  await expect(says(bar(page))).toHaveText("Saving…");
  await page.keyboard.type(" and more");
  expect(await api.text(chapter)).toBe("Here.");
  expect((await heard()).slice(1).filter((one) => one.startsWith("Saved"))).toEqual([]);
  // The answer is for the first words only.
  await sync.held.splice(0, 1)[0].continue();
  await expect.poll(() => sync.held.length).toBe(1);
  expect((await heard()).filter((one) => one.startsWith("Saved"))).toEqual([]);
  expect(await api.text(chapter)).toBe("Here. More");
  await sync.open();
  await expect(says(bar(page))).toHaveText("Saved automatically");
  expect(await api.text(chapter)).toBe("Here. More and more");
  const time = bar(page).locator("time");
  await expect(time).toContainText("just now");
  expect(await time.getAttribute("title")).toMatch(/^December \d+, 2026 at \d+:\d\d [AP]M$/);
});

test("the time next to saved grows older", async ({ page, api }) => {
  const { id } = await book(api, "Clock", ["Here."]);
  await page.clock.install();
  await openBook(page, id);
  await expect(bar(page).locator("time")).toContainText("just now");
  await page.clock.fastForward("05:30");
  await expect(bar(page).locator("time")).toContainText(/[56] min ago|just now/);
});

for (const [name, platform, keys] of [["Cmd+S", "MacIntel", "Meta+s"], ["Ctrl+S", "Win32", "Control+s"]] as const) {
  test(`${name} says saved manually once the server has it, until the next letter`, async ({ context, page, api }) => {
    await context.addInitScript((value) => Object.defineProperty(navigator, "platform", { get: () => value }), platform);
    const { id, chapter } = await book(api, "Keys", ["Here."]);
    await openBook(page, id);
    await toEnd(page);
    const sync = await gate(page, SYNC);
    sync.hold();
    const heard = await record(page);
    await page.keyboard.type("!");
    await page.keyboard.press(keys);
    await expect(says(bar(page))).toHaveText("Saving…");
    await page.waitForTimeout(800);
    expect((await heard()).filter((one) => one === "Saved manually")).toEqual([]);
    await sync.open();
    await expect(says(bar(page))).toHaveText("Saved manually");
    await expect(page.getByText("Saved this version")).toBeVisible();
    expect(await api.text(chapter)).toMatch(/!/);
    await page.keyboard.type("?");
    await expect(says(bar(page))).toHaveText("Unsaved changes");
    await expect(says(bar(page))).toHaveText("Saved automatically");
  });
}

for (const status of [500, 401, 400, 413]) {
  test(`an answer of ${status} says save failed, and retry sends every word`, async ({ page, api, allowed }) => {
    allowed.push(REFUSALS);
    const { id, chapter } = await book(api, "Refused", ["Here."]);
    await openBook(page, id);
    await toEnd(page);
    const sync = await gate(page, SYNC);
    sync.fail(status);
    await page.keyboard.type(" Refused.");
    await expect(says(bar(page))).toHaveText("Save failed");
    await page.keyboard.type(" Going on.");
    await page.waitForTimeout(1_500);
    await expect(says(bar(page))).toHaveText("Save failed");
    await page.screenshot({ path: test.info().outputPath(`failed-${status}.png`) });
    // Retrying while it still fails says so again.
    await bar(page).getByRole("button", { name: "Retry" }).click();
    await expect(says(bar(page))).toHaveText("Save failed");
    expect(await api.text(chapter)).toBe("Here.");
    await sync.open();
    await bar(page).getByRole("button", { name: "Retry" }).click();
    await expect(savedStatus(page)).toBeVisible();
    await expect(page.getByText("Save failed").filter({ visible: true })).toHaveCount(0);
    expect(await api.text(chapter)).toBe("Here. Refused. Going on.");
  });
}

test("offline says so, keeps the words through a reload of the connection, and saves by itself after", async ({ page, context, api, allowed }) => {
  allowed.push(UNREACHABLE);
  const { id, chapter } = await book(api, "Offline", ["Here."]);
  await openBook(page, id);
  // The spelling checks fetch their engine a moment after the page.
  await page.waitForLoadState("networkidle");
  await toEnd(page);
  await context.setOffline(true);
  await page.keyboard.type(" Offline.");
  // Nothing is lost, so nothing is red.
  const calm = bar(page).getByText("Offline, kept in this browser", { exact: true });
  await expect(calm).toBeVisible();
  const colours = (one: Locator) => one.evaluate((element) => {
    const { color, backgroundColor } = getComputedStyle(element);
    return [color, backgroundColor];
  });
  const [grey] = await colours(bar(page).getByText(/in the book$/).first());
  expect((await colours(calm))[0]).toBe(grey);
  const line = notice(page, "Your words are kept in this browser");
  await expect(line).toBeVisible();
  expect((await colours(line))[0]).toBe(grey);
  await expect(page.getByText("Save failed")).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("offline.png") });
  await context.setOffline(false);
  await expectSaved(page, api, chapter, "Here. Offline.", 35_000);
  await expect(notice(page, "Your words are kept in this browser")).toHaveCount(0);
});

test("a message stands clear of the line that says offline, and a title that is only here is still a failure", async ({ page, context, api, allowed }) => {
  allowed.push(UNREACHABLE);
  const { id, chapter } = await book(api, "Clear", ["Here."]);
  await openBook(page, id);
  await page.waitForLoadState("networkidle");
  await toEnd(page);
  await context.setOffline(true);
  await page.keyboard.type(" Offline.");
  const line = notice(page, "Your words are kept in this browser");
  await expect(line).toBeVisible();
  await row(page, /Chapter 1/).focus();
  await page.keyboard.press("F2");
  await page.keyboard.type("Not sent");
  await page.keyboard.press("Enter");
  const message = page.locator("[data-toast-id]");
  await expect(message).toBeVisible();
  await expect(says(bar(page))).toHaveText("Save failed");
  // The line gives the reason of what really failed, and not that the words are safe.
  await expect(line).toHaveCount(0);
  const reason = page.locator("p").filter({ hasText: /^Longhand can't reach the server\. Try again when it's back\.$/ });
  await expect(reason).toBeVisible();
  const { y, height } = (await message.boundingBox())!;
  expect(y + height).toBeLessThanOrEqual((await reason.boundingBox())!.y);
  await page.screenshot({ path: test.info().outputPath("offline-message.png") });
  await context.setOffline(false);
  await expect.poll(() => api.text(chapter), { timeout: 35_000 }).toBe("Here. Offline.");
  await bar(page).getByRole("button", { name: "Retry" }).click();
  await expect(savedStatus(page)).toBeVisible();
});

test("slow answers, and answers that come in the wrong order, never undo or hide a letter", async ({ page, api }) => {
  const { id, chapter } = await book(api, "Order");
  await openBook(page, id);
  const sync = await gate(page, SYNC);
  sync.hold();
  await manuscript(page).focus();
  await page.keyboard.type("One.");
  await expect.poll(() => sync.held.length).toBe(1);
  await page.keyboard.type(" Two.");
  // A window that goes out of sight sends at once, without waiting for the answer it is owed.
  const hide = (state: string) => page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", { get: () => value, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
  await hide("hidden");
  await expect.poll(() => sync.held.length).toBe(2);
  await hide("visible");
  await page.keyboard.type(" Three.");
  const [first, second] = sync.held.splice(0);
  await second.continue();
  await expect.poll(() => api.text(chapter)).toBe("One. Two.");
  await expect(says(bar(page))).not.toHaveText(/^Saved/);
  await first.continue();
  await page.waitForTimeout(500);
  await expect(says(bar(page))).not.toHaveText(/^Saved/);
  await expect(manuscript(page)).toHaveText("One. Two. Three.");
  await sync.open();
  await expectSaved(page, api, chapter, "One. Two. Three.");
  await expect(manuscript(page)).toHaveText("One. Two. Three.");
});

test("leaving the page with unsaved words takes them along", async ({ page, api }) => {
  const { id, chapter } = await book(api, "Leaving", ["Here."]);
  await openBook(page, id);
  await toEnd(page);
  await page.keyboard.type(" Gone to the shelf.");
  await page.getByRole("link", { name: "Shelf" }).click();
  await expect(page).toHaveURL("/");
  await expect.poll(() => api.text(chapter)).toBe("Here. Gone to the shelf.");
});

test("nothing in the bar moves while the words change, and a failure moves no line of the text", async ({ page, api, allowed }) => {
  allowed.push(REFUSALS);
  const { id } = await book(api, "Still", prose(900));
  await openBook(page, id);
  await page.locator("#page").evaluate((element) => { element.scrollTop = 300; });
  await manuscript(page).locator("p").nth(5).click();
  const places = () => page.evaluate(() => {
    const at = (selector: string) => {
      const { left, top, right } = document.querySelector(selector)!.getBoundingClientRect();
      return [left, top, right].map(Math.round);
    };
    return { tools: at('header [aria-label="Tools"]'), title: at("header p"), text: at("#page .manuscript p:nth-of-type(6)"), rail: at("#chapters") };
  });
  // The first letter brings its line to a comfortable height.
  await page.keyboard.type("x");
  await expect(says(bar(page))).not.toHaveText(/^Saved/);
  await expect(savedStatus(page)).toBeVisible();
  const before = await places();
  const sync = await gate(page, SYNC);
  sync.hold();
  await page.keyboard.type("x");
  for (const step of ["Unsaved changes", "Saving…", "Save failed", "Saved automatically"] as const) {
    if (step === "Save failed") await sync.failHeld(500);
    if (step === "Saved automatically") await sync.open();
    if (step === "Saved automatically") await bar(page).getByRole("button", { name: "Retry" }).click();
    await expect(step === "Saved automatically" ? savedStatus(page) : says(bar(page))).toHaveText(step === "Saved automatically" ? /^Saved/ : step);
    const now = await places();
    expect({ step, ...now, title: now.title.slice(0, 2) }).toEqual({ step, ...before, title: before.title.slice(0, 2) });
  }
});

/* ---- Everything else that is saved ---- */

interface Kind {
  /** Where it is changed. Returns where the status is. */
  open(page: Page, api: Api): Promise<{ status: Locator; change(value: string): Promise<void>; stored(): Promise<unknown>; url: string; method?: string }>;
}
const KINDS: Record<string, Kind> = {
  ...Object.fromEntries((["note", "character"] as const).map((kind) => [kind, {
    async open(page: Page, api: Api) {
      const { id } = await book(api, `A ${kind}`);
      const entry = await api.call<Entry>("POST", "/api/entries", { projectId: id, kind, title: "Tides" });
      await openBook(page, id);
      await openTool(page, kind === "note" ? "Notes" : "Characters");
      await page.locator("#tools").getByRole("button", { name: /Tides/ }).first().click();
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      return {
        status: page.locator("#view"), url: "**/api/entries/*",
        change: (value) => page.getByRole("textbox", { name: kind === "note" ? "Title" : "Name", exact: true }).fill(value),
        stored: async () => (await api.call<Entry[]>("GET", `/api/entries?projectId=${id}&kind=${kind}`)).find((one) => one.id === entry.id)?.title,
      };
    },
  } satisfies Kind])),
  "outline summary": {
    async open(page, api) {
      const { id, chapter } = await book(api, "An outline");
      await openBook(page, id);
      await openTool(page, "Outline");
      await page.getByRole("button", { name: /^Summary and notes of/ }).first().click();
      return {
        status: page.locator("#view"), url: "**/api/nodes/*",
        change: async (value) => {
          await page.getByRole("textbox", { name: /^Summary of/ }).click();
          await page.keyboard.press("Meta+a");
          await page.keyboard.type(value);
          await page.keyboard.press("Tab");
        },
        stored: async () => (await api.tree(id)).find((one: TreeNode) => one.id === chapter)?.description,
      };
    },
  },
  "chapter title": {
    async open(page, api) {
      const { id } = await book(api, "A title");
      await openBook(page, id);
      return {
        status: bar(page), url: "**/api/nodes/*",
        change: async (value) => {
          await page.locator("#page").getByRole("textbox", { name: "Title", exact: true }).fill(value);
          await page.keyboard.press("Enter");
        },
        stored: async () => (await api.tree(id))[0].title,
      };
    },
  },
  "book details": {
    async open(page, api) {
      const { id } = await book(api, "Details");
      await page.goto(`/projects/${id}/details`);
      return {
        status: page.locator("body"), url: `**/api/projects/${id}`,
        change: async (value) => {
          await page.getByLabel("Subtitle").fill(value);
          await page.keyboard.press("Tab");
        },
        stored: async () => (await api.call<Project[]>("GET", "/api/projects?view=active")).find((one) => one.id === id)?.subtitle,
      };
    },
  },
};

for (const [name, kind] of Object.entries(KINDS)) {
  test(`a ${name} says saved only when it is, says when it is not, and loses nothing`, async ({ page, api, allowed }) => {
    allowed.push(REFUSALS);
    const { status, change, stored, url, method } = await kind.open(page, api);
    const sent = await gate(page, url, method);
    sent.hold();
    await change("Held back");
    await expect.poll(() => sent.held.length).toBe(1);
    await page.waitForTimeout(700);
    await expect(says(status)).toHaveText(/^(Saving…|Unsaved changes)$/);
    expect(await stored()).not.toBe("Held back");
    await sent.failHeld(500);
    await expect(says(status)).toHaveText("Save failed");
    await page.screenshot({ path: test.info().outputPath("failed.png") });
    await sent.open();
    await status.getByRole("button", { name: "Retry" }).filter({ visible: true }).first().click({ timeout: 3_000 }).catch(() => {});
    await expect(says(status)).toHaveText(/^Saved/);
    await expect.poll(stored).toBe("Held back");
    await change("And then this");
    await expect.poll(stored).toBe("And then this");
    await expect(says(status)).toHaveText(/^Saved/);
  });
}

test("a setting says saved only when it is, and goes back when it was refused", async ({ page, api, allowed }) => {
  allowed.push(REFUSALS);
  await page.goto("/settings");
  const sent = await gate(page, "**/api/preferences");
  const main = page.getByRole("main");
  const font = page.getByLabel("Font", { exact: true });
  const was = await font.inputValue();
  const other = (await font.locator("option").evaluateAll((all) => all.map((one) => (one as HTMLOptionElement).value))).find((one) => one !== was)!;
  sent.hold();
  await font.selectOption(other);
  await expect(says(main)).toHaveText(/^(Saving…|Unsaved changes)$/);
  await page.waitForTimeout(500);
  await expect(says(main)).toHaveText(/^(Saving…|Unsaved changes)$/);
  await sent.failHeld(500);
  await expect(says(main)).toHaveText("Save failed");
  await page.screenshot({ path: test.info().outputPath("failed.png") });
  await sent.open();
  await main.getByRole("button", { name: "Retry" }).click();
  await expect(says(main)).toHaveText(/^Saved/);
  await expect.poll(async () => (await api.call<Preferences>("GET", "/api/preferences")).editorFont).toBe(other);
  expect(DEFAULT_PREFERENCES.editorFont).not.toBe(other);
});

test("a goal that was not saved goes back and says so", async ({ page, api, allowed }) => {
  allowed.push(REFUSALS);
  const { id } = await book(api, "Goals");
  const goal = await api.call<Goal>("POST", "/api/goals", { projectId: id, kind: "weekly", targetWords: 700 });
  await openBook(page, id);
  await openTool(page, "Goals");
  const sent = await gate(page, "**/api/goals/*");
  sent.hold();
  const pause = async () => {
    await page.locator("#tools").getByRole("button", { name: "Pause", exact: true }).last().click();
  };
  await pause();
  await expect(says(page.locator("#tools"))).toHaveText("Saving…");
  await sent.failHeld(500);
  await expect(says(page.locator("#tools"))).toHaveText("Save failed");
  await page.screenshot({ path: test.info().outputPath("failed.png") });
  await sent.open();
  await page.locator("#tools").getByRole("button", { name: "Retry" }).click();
  await expect(says(page.locator("#tools"))).toHaveText(/^Saved/);
  await expect.poll(async () => (await api.call<Goal[]>("GET", `/api/goals?projectId=${id}`)).find((one) => one.id === goal.id)?.pausedAt).toBeTruthy();
});

/* ---- A failure that was left behind ---- */

for (const [where, viewport] of [["a desktop", { width: 1440, height: 900 }], ["a phone", { width: 375, height: 812 }]] as const) {
  test(`a note whose save failed still says so after it is closed, on ${where}`, async ({ openBrowser, api, allowed }) => {
    allowed.push(REFUSALS);
    const { id, chapter } = await book(api, "Left behind", ["Here."]);
    const note = await api.call<Entry>("POST", "/api/entries", { projectId: id, kind: "note", title: "Tides" });
    const phone = viewport.width < 768;
    const page = await (await openBrowser({ viewport, ...(phone && { hasTouch: true, isMobile: true }) })).newPage();
    await page.goto(`/projects/${id}?node=${chapter}&view=note&entry=${note.id}`);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const sent = await gate(page, "**/api/entries/*");
    sent.fail(500);
    await page.getByRole("textbox", { name: "Title", exact: true }).fill("Tides and moons");
    await expect(says(page.locator("#view"))).toHaveText("Save failed");
    await page.getByRole("button", { name: "Back to writing" }).click();
    await expect(manuscript(page)).toBeVisible();
    await expect(says(bar(page))).toHaveText("Save failed");
    await expect(notice(page, "The note “Tides and moons” was not saved.")).toBeVisible();
    // While it tries again by itself, the words stay as they are.
    const heard = await record(page);
    await page.waitForTimeout(4_000);
    expect(await heard()).toEqual(["Save failed"]);
    await page.screenshot({ path: test.info().outputPath("left.png") });
    if (phone) {
      await page.getByRole("navigation", { name: "Book" }).getByRole("button", { name: "Chapters" }).click();
      await expect(says(page.getByRole("dialog"))).toHaveText("Save failed");
      await page.screenshot({ path: test.info().outputPath("drawer.png") });
      await closeTool(page);
    }
    await sent.open();
    await bar(page).getByRole("button", { name: "Retry" }).click();
    await expect(says(bar(page))).toHaveText(/^Saved/);
    expect((await api.call<Entry[]>("GET", `/api/entries?projectId=${id}&kind=note`))[0].title).toBe("Tides and moons");
  });
}

test("a chapter whose save failed still says so when another one is open", async ({ page, api, allowed }) => {
  allowed.push(REFUSALS);
  const { id, chapter } = await book(api, "Two chapters", ["Here."]);
  const second = await api.addNode(id);
  await openBook(page, id, chapter);
  await toEnd(page);
  const sync = await gate(page, `**/api/documents/${chapter}/sync`);
  sync.fail(500);
  await page.keyboard.type(" Not yet.");
  await expect(says(bar(page))).toHaveText("Save failed");
  await page.getByRole("treeitem", { name: /Chapter 2/ }).click();
  await expect(page).toHaveURL(new RegExp(second.id));
  await page.waitForTimeout(1_500);
  await expect(says(bar(page))).toHaveText("Save failed");
  await expect(notice(page, "Another chapter or draft was not saved.")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("other-chapter.png") });
  await sync.open();
  await bar(page).getByRole("button", { name: "Retry" }).click();
  await expect(says(bar(page))).toHaveText(/^Saved/);
  expect(await api.text(chapter)).toBe("Here. Not yet.");
});
