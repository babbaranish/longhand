import type { Page } from "@playwright/test";
import type { Draft, Entry, VersionInfo } from "@/lib/types";
import { expect, SIGNED_OUT, signIn, test, type Api } from "./fixtures";
import { prose } from "./prose";
import { blocks, closeTab, expectSaved, manuscript, openBook, openTool, row, savedStatus, toEnd, UNREACHABLE } from "./workspace";

const SENTENCE = "Every word of this must survive, down to the very last letter";

for (const server of ["reachable", "unreachable"] as const) {
  test(`a page that crashes right after typing loses nothing, server ${server}`, async ({ page, context, api, allowed }) => {
    if (server === "unreachable") allowed.push(UNREACHABLE);
    const { id } = await api.createBook("Crash");
    const [chapter] = await api.tree(id);
    await openBook(page, id);
    if (server === "unreachable") await page.route("**/api/documents/*/sync", (route) => route.abort());
    const cdp = await context.newCDPSession(page);
    const crashed = page.waitForEvent("crash");
    // As fast as a person types. 60 keys in the same instant as the crash do not reach the browser's storage.
    await expect(manuscript(page)).toBeFocused();
    await page.keyboard.type(SENTENCE, { delay: 60 });
    // Never answers, because the page that would is gone.
    cdp.send("Page.crash").catch(() => {});
    await crashed;
    await page.close();

    const again = await context.newPage();
    await openBook(again, id);
    await expect(manuscript(again)).toHaveText(SENTENCE);
    await expectSaved(again, api, chapter.id, SENTENCE);
  });

  test(`a tab closed within 100 ms of the last key loses nothing, server ${server}`, async ({ page, context, api, allowed }) => {
    if (server === "unreachable") allowed.push(UNREACHABLE);
    const { id } = await api.createBook("Closed");
    const [chapter] = await api.tree(id);
    await openBook(page, id);
    if (server === "unreachable") await page.route("**/api/documents/*/sync", (route) => route.abort());
    await expect(manuscript(page)).toBeFocused();
    await page.keyboard.type(SENTENCE);
    // Asked for within a few milliseconds of the last key.
    await closeTab(page);

    const again = await context.newPage();
    await openBook(again, id);
    await expect(manuscript(again)).toHaveText(SENTENCE);
    await expectSaved(again, api, chapter.id, SENTENCE);
  });
}

/** Said while text waits in this browser. The middle of it is the promise these tests hold the app to. */
const KEPT = "Longhand can't reach the server. Your words are kept in this browser and will be sent when the connection is back.";
/** The bar keeps a hidden copy of the reason, for narrower places. */
const keptNotice = (page: Page) => page.getByText(KEPT, { exact: true }).filter({ visible: true }).and(page.locator("p"));

test("a reload in the middle of typing loses nothing", async ({ page, api }) => {
  const { id } = await api.createBook("Reload");
  const [chapter] = await api.tree(id);
  await openBook(page, id);
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type(SENTENCE);
  await page.reload();
  await expect(manuscript(page)).toHaveText(SENTENCE);
  await expectSaved(page, api, chapter.id, SENTENCE);
});

test("text left by a crash is sent from the shelf, without opening the book", async ({ page, context, api, allowed }) => {
  allowed.push(UNREACHABLE);
  const { id } = await api.createBook("Leftovers");
  const [chapter] = await api.tree(id);
  await openBook(page, id);
  await page.route("**/api/documents/*/sync", (route) => route.abort());
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type(SENTENCE);
  await page.close();
  expect(await api.text(chapter.id)).toBe("");
  await (await context.newPage()).goto("/");
  await expect.poll(() => api.text(chapter.id)).toBe(SENTENCE);
});

test("offline writing is kept and sent when the connection is back", async ({ page, context, api, allowed }) => {
  allowed.push(UNREACHABLE);
  const { id } = await api.createBook("Offline");
  const [chapter] = await api.tree(id);
  await openBook(page, id);
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("Online. ");
  await expectSaved(page, api, chapter.id, "Online. ");
  await context.setOffline(true);
  await page.keyboard.type("Offline.");
  await expect(page.getByText("Offline, kept in this browser", { exact: true })).toBeVisible();
  await expect(keptNotice(page)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: KEPT })).toHaveCount(1);
  expect(await api.text(chapter.id)).toBe("Online. ");
  await context.setOffline(false);
  await expectSaved(page, api, chapter.id, "Online. Offline.");
});

test("offline writing survives closing the tab before the connection is back", async ({ page, context, api, allowed }) => {
  allowed.push(UNREACHABLE);
  const { id } = await api.createBook("Offline and closed");
  const [chapter] = await api.tree(id);
  await openBook(page, id);
  await context.setOffline(true);
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type(SENTENCE);
  await closeTab(page);
  await context.setOffline(false);
  const again = await context.newPage();
  await openBook(again, id);
  await expect(manuscript(again)).toHaveText(SENTENCE);
  await expectSaved(again, api, chapter.id, SENTENCE);
});

test("a new chapter written on another device is not shown as an empty page offline", async ({ page, context, openBrowser, api, allowed }) => {
  allowed.push(UNREACHABLE);
  const { id } = await api.createBook("Opened once");
  const [chapter] = await api.tree(id);
  const sync = "**/api/documents/*/sync";
  // This browser keeps the blank paragraph, and nothing is written here.
  await openBook(page, id);
  await expect(savedStatus(page)).toBeVisible();
  await closeTab(page);
  const other = await (await openBrowser()).newPage();
  await openBook(other, id);
  await expect(manuscript(other)).toBeFocused();
  await other.keyboard.type(SENTENCE);
  await expectSaved(other, api, chapter.id, SENTENCE);

  const again = await context.newPage();
  await again.route(sync, (route) => route.abort());
  await again.goto(`/projects/${id}`);
  await expect(again.getByText(/^This chapter isn't stored in this browser/).filter({ visible: true }).first()).toBeVisible();
  await expect(manuscript(again)).toHaveCount(0);
  await again.unroute(sync);
  await expect(manuscript(again)).toHaveText(SENTENCE, { timeout: 40_000 });
});

test("typing goes on through server errors, and everything arrives after", async ({ page, api, allowed }) => {
  allowed.push(UNREACHABLE, /Failed to load resource.* 500 /);
  const { id } = await api.createBook("Errors");
  const [chapter] = await api.tree(id);
  const sync = "**/api/documents/*/sync";
  await openBook(page, id);

  await page.route(sync, (route) => route.abort());
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("Aborted. ");
  await expect(keptNotice(page)).toBeVisible();
  await page.unroute(sync);

  await page.route(sync, (route) => route.fulfill({ status: 500, body: "broken" }));
  await page.keyboard.type("Refused. ");
  await expect(page.getByText(/^The server could not save your latest changes/).filter({ visible: true })).toBeVisible({ timeout: 20_000 });
  await page.keyboard.type("Still typing.");
  await expect(manuscript(page)).toHaveText("Aborted. Refused. Still typing.");
  await page.unroute(sync);

  await page.getByRole("button", { name: "Retry" }).click();
  await expectSaved(page, api, chapter.id, "Aborted. Refused. Still typing.", 30_000);
});

test("an answer that never comes back does not duplicate text", async ({ page, api, allowed }) => {
  allowed.push(UNREACHABLE);
  const { id } = await api.createBook("Lost answer");
  const [chapter] = await api.tree(id);
  const sync = "**/api/documents/*/sync";
  await openBook(page, id);
  // The server takes the text, but the browser never hears of it.
  await page.route(sync, async (route) => {
    await route.fetch();
    await route.abort();
  });
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type(SENTENCE);
  await expect.poll(() => api.text(chapter.id)).toBe(SENTENCE);
  await page.unroute(sync);
  await expectSaved(page, api, chapter.id, SENTENCE, 30_000);
  expect(await blocks(page)).toEqual([SENTENCE]);
});

test("two tabs on one chapter show the same text", async ({ page, context, api }) => {
  const { id } = await api.createBook("Two tabs");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, ["First.", "Second."]);
  const other = await context.newPage();
  await openBook(page, id);
  await openBook(other, id);
  await toEnd(page);
  await page.keyboard.type(" From one.");
  await expect(manuscript(other)).toContainText("From one.");
  await toEnd(other);
  await other.keyboard.type(" From two.");
  await expect(manuscript(page)).toContainText("From two.");
  const merged = ["First.", "Second. From one. From two."];
  expect(await blocks(page)).toEqual(merged);
  expect(await blocks(other)).toEqual(merged);
  await expectSaved(page, api, chapter.id, merged.join("\n"));
});

for (const how of ["online", "with one of them offline"] as const) {
  test(`edits in two browsers merge, ${how}`, async ({ page, context, openBrowser, api, allowed }) => {
    test.setTimeout(90_000);
    allowed.push(UNREACHABLE);
    const { id } = await api.createBook("Two browsers");
    const [chapter] = await api.tree(id);
    await api.write(chapter.id, ["Alpha.", "Beta.", "Gamma."]);
    const other = await (await openBrowser()).newPage();
    await openBook(page, id);
    await openBook(other, id);
    if (how !== "online") await context.setOffline(true);
    await manuscript(page).locator("p").first().click();
    await page.keyboard.press("End");
    await toEnd(other);
    await Promise.all([page.keyboard.type(" Written here.", { delay: 20 }), other.keyboard.type(" Written there.", { delay: 20 })]);
    if (how !== "online") await context.setOffline(false);
    const merged = ["Alpha. Written here.", "Beta.", "Gamma. Written there."];
    await expectSaved(page, api, chapter.id, merged.join("\n"), 20_000);
    // An idle window asks for news every 30 seconds.
    for (const each of [page, other]) await expect.poll(() => blocks(each), { timeout: 40_000 }).toEqual(merged);
  });
}

test("changing chapters right after typing loses nothing", async ({ page, api }) => {
  const { id } = await api.createBook("Switching");
  const [first] = await api.tree(id);
  const second = await api.addNode(id, { title: "Second" });
  await openBook(page, id, first.id);
  await manuscript(page).focus();
  await page.keyboard.type("In the first.");
  await row(page, /^Chapter 2, Second/).click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Second");
  await expect(manuscript(page)).toHaveText("");
  await manuscript(page).focus();
  await page.keyboard.type("In the second.");
  await row(page, /^Chapter 1/).click();
  await expect(manuscript(page)).toHaveText("In the first.");
  await expect.poll(() => api.text(first.id)).toBe("In the first.");
  await expect.poll(() => api.text(second.id)).toBe("In the second.");
});

test("signing out with unsent text warns, and works once it is sent", async ({ openBrowser, api, allowed }) => {
  allowed.push(UNREACHABLE);
  const { id } = await api.createBook("Unsent");
  const [chapter] = await api.tree(id);
  // A session of its own: signing out must not end the one the other tests share.
  const context = await openBrowser({ storageState: SIGNED_OUT });
  const page = await context.newPage();
  await signIn(page);
  await context.route("**/api/documents/*/sync", (route) => route.abort());
  await page.goto(`/projects/${id}`);
  await expect(page.getByText("Longhand can't reach the server").first()).toBeVisible();
  await context.unroute("**/api/documents/*/sync");
  await page.reload();
  await expect(manuscript(page)).toBeVisible();
  await context.route("**/api/documents/*/sync", (route) => route.abort());
  await manuscript(page).focus();
  await page.keyboard.type(SENTENCE);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Some of your text has not reached the server" })).toBeVisible({ timeout: 20_000 });
  // Still signed in, with the copy in this browser untouched.
  await page.reload();
  await expect(page).toHaveURL("/settings");

  await context.unroute("**/api/documents/*/sync");
  await openBook(page, id);
  await expectSaved(page, api, chapter.id, SENTENCE);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL("/sign-in");
  // Nothing of the manuscript stays behind in this browser.
  expect(await page.evaluate(async () => (await indexedDB.databases()).map(({ name }) => name))).not.toContain(`longhand:${chapter.id}`);
});

test("a version restored while another browser is offline does not swallow what was written there", async ({ page, openBrowser, api, allowed }) => {
  test.setTimeout(90_000);
  allowed.push(UNREACHABLE);
  const { id } = await api.createBook("Restore and offline");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, ["The old line."]);
  await api.call("POST", `/api/documents/${chapter.id}/versions`, { name: "Old" });
  await openBook(page, id);
  await toEnd(page);
  await page.keyboard.type(" With a newer ending.");
  await expectSaved(page, api, chapter.id, "The old line. With a newer ending.");

  const away = await openBrowser();
  const other = await away.newPage();
  await openBook(other, id);
  await expect(manuscript(other)).toContainText("With a newer ending.");
  await away.setOffline(true);
  await toEnd(other);
  await other.keyboard.type(" Written on the train.");
  await expect(keptNotice(other)).toBeVisible();

  await openTool(page, "Versions");
  await page.getByRole("button", { name: /^Old/ }).click();
  await page.getByRole("button", { name: "Restore this version" }).click();
  await expect(manuscript(page)).toHaveText("The old line.");
  await away.setOffline(false);
  await expect(savedStatus(other)).toBeVisible({ timeout: 40_000 });

  const versions = await api.call<VersionInfo[]>("GET", `/api/documents/${chapter.id}/versions`);
  const texts = await Promise.all(versions.map(async (version) => (await api.call<{ text: string }>("GET", `/api/versions/${version.id}`)).text));
  expect([await api.text(chapter.id), ...texts].filter((text) => text.includes("Written on the train."))).not.toEqual([]);
});

test("a note changed in two browsers keeps both texts", async ({ page, openBrowser, api, allowed }) => {
  allowed.push(/Failed to load resource.* 409 /);
  const { id } = await api.createBook("Shared note");
  const note = await api.call<Entry>("POST", "/api/entries", { kind: "note", projectId: id, title: "Tides", body: "Start." });
  const other = await (await openBrowser()).newPage();
  for (const each of [page, other]) {
    await openBook(each, id);
    await openTool(each, "Notes");
    await each.getByRole("button", { name: /Tides/ }).click();
    await each.getByRole("region", { name: "Note" }).getByRole("button", { name: "Edit" }).click();
    await expect(each.getByLabel("Text", { exact: true })).toHaveValue("Start.");
  }
  await page.getByLabel("Text", { exact: true }).fill("Start. High water at six.");
  const read = () => api.call<Entry[]>("GET", `/api/entries?projectId=${id}&kind=note`);
  await expect.poll(async () => (await read()).find((entry) => entry.id === note.id)?.body).toContain("High water at six.");
  await other.getByLabel("Text", { exact: true }).fill("Start. Low water at noon.");
  await expect.poll(async () => JSON.stringify(await read())).toContain("Low water at noon.");
  // Wherever the second text went, the first must still be there after it.
  await other.waitForTimeout(2_000);
  const all = JSON.stringify(await read());
  expect(all).toContain("High water at six.");
  expect(all).toContain("Low water at noon.");
});

test("words typed into a quick note while it is being saved are kept", async ({ page, api }) => {
  const { id } = await api.createBook("Quick note");
  await openBook(page, id);
  await openTool(page, "Notes");
  await page.route("**/api/entries", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route.continue();
  });
  const box = page.getByLabel("New note");
  await box.fill("First thought.");
  await page.getByRole("button", { name: "Add note" }).click();
  await box.press("Meta+ArrowDown");
  await page.keyboard.type(" Second thought.", { delay: 20 });
  const read = () => api.call<Entry[]>("GET", `/api/entries?projectId=${id}&kind=note`);
  await expect.poll(async () => JSON.stringify(await read())).toContain("First thought.");
  await page.waitForTimeout(500);
  expect(`${await box.inputValue()} ${JSON.stringify(await read())}`).toContain("Second thought.");
});

test("typing into a paragraph that a restore removes ends in the text or in a version", async ({ page, openBrowser, api }) => {
  test.setTimeout(90_000);
  const { id } = await api.createBook("Late changes");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, ["The old opening."]);
  await api.call("POST", `/api/documents/${chapter.id}/versions`, { name: "Old" });
  await openBook(page, id);
  await toEnd(page);
  await page.keyboard.press("Enter");
  await page.keyboard.type("A later paragraph.");
  await expectSaved(page, api, chapter.id, "The old opening.\nA later paragraph.");
  const other = await (await openBrowser()).newPage();
  await openBook(other, id);
  await expect(manuscript(other)).toContainText("A later paragraph.");
  await openTool(page, "Versions");
  await page.getByRole("button", { name: /^Old/ }).click();
  await toEnd(other);
  const typing = other.keyboard.type(" Written in the middle of it all.", { delay: 60 });
  await other.waitForTimeout(700);
  await page.getByRole("button", { name: "Restore this version" }).click();
  await typing;
  await expect(manuscript(page)).toContainText("The old opening.");
  const kept = async () => {
    const versions = await api.call<VersionInfo[]>("GET", `/api/documents/${chapter.id}/versions`);
    const late = versions.filter((version) => version.name === "Late changes from another device");
    const texts = await Promise.all(late.map(async (version) => (await api.call<{ text: string }>("GET", `/api/versions/${version.id}`)).text));
    return [await api.text(chapter.id), ...texts].join("\n\n");
  };
  // Letters typed on both sides of the restore may end up in two places, but every one of them must be somewhere.
  await expect.poll(async () => {
    const all = await kept();
    return all.includes("Written in the middle of it all.") ? "all in one place" : all;
  }, { timeout: 40_000 }).toBe("all in one place");
});

test("a window on the first draft goes on saving there after another draft became the primary one", async ({ page, context, api, allowed }) => {
  allowed.push(UNREACHABLE);
  const { id } = await api.createBook("Two drafts");
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, ["The first draft."]);
  await openBook(page, id);
  const second = await api.call<Draft>("POST", `/api/nodes/${chapter.id}/drafts`, { name: "Second draft", copyOf: chapter.id });
  expect(second.id).not.toBe(chapter.id);
  await toEnd(page);
  await page.keyboard.type(" Before.", { delay: 30 });
  const before = page.keyboard.type(" While it changes.", { delay: 60 });
  await api.call("PATCH", `/api/documents/${second.id}`, { isPrimary: true });
  await before;
  await expect.poll(() => api.text(chapter.id)).toBe("The first draft. Before. While it changes.");

  await page.keyboard.type(" After.", { delay: 30 });
  await expect.poll(() => api.text(chapter.id)).toBe("The first draft. Before. While it changes. After.");
  await context.setOffline(true);
  await page.keyboard.type(" Offline.", { delay: 30 });
  await closeTab(page);
  await context.setOffline(false);
  // The address without a draft opens the new primary one. What was only here still goes to the draft it was written in.
  const again = await context.newPage();
  await openBook(again, id);
  await expect(manuscript(again)).toHaveText("The first draft.");
  await expect.poll(() => api.text(chapter.id), { timeout: 40_000 }).toBe("The first draft. Before. While it changes. After. Offline.");
  expect(await api.text(second.id)).toBe("The first draft.");
  expect((await api.tree(id))[0]).toMatchObject({ documentId: second.id, wordCount: 3 });
});

/** Writes down every number on the desk at every frame, when it changes. */
async function watchNumbers(page: Page) {
  await page.evaluate(() => {
    const seen: Record<string, number[]> = {};
    (window as unknown as { seen: typeof seen }).seen = seen;
    const note = (name: string, found: string | null | undefined) => {
      const value = found ? Number(found.replaceAll(",", "")) : NaN;
      const list = (seen[name] ??= []);
      if (!Object.is(list.at(-1), value)) list.push(value);
    };
    const look = () => {
      const bar = Array.from(document.querySelectorAll("header p"), (p) => p.textContent ?? "").find((text) => text.includes("in the book"));
      note("book", bar?.match(/([\d,]+)(?: words?)? in the book/)?.[1]);
      note("list", document.querySelector("#chapters p.tabular-nums")?.textContent?.match(/[\d,]+/)?.[0]);
      for (const row of document.querySelectorAll("#chapters [role=treeitem]")) {
        const label = row.getAttribute("aria-label") ?? "";
        const chapter = label.match(/^Chapter \d+/)?.[0];
        if (chapter) note(chapter, label.match(/([\d,]+) words?/)?.[1]);
      }
      const today = Array.from(document.querySelectorAll("#tools tr")).find((each) => each.firstElementChild?.textContent === "Today");
      if (today) note("today", today.children[1]?.textContent);
      requestAnimationFrame(look);
    };
    look();
  });
  return async () => {
    const seen = await page.evaluate(() => (window as unknown as { seen: Record<string, number[]> }).seen);
    return {
      last: Object.fromEntries(Object.entries(seen).map(([name, values]) => [name, values.at(-1)])),
      drops: Object.entries(seen).flatMap(([name, values]) => values.flatMap((value, i) =>
        Number.isNaN(value) || (i > 0 && value < values[i - 1]) ? [`${name}: ${values[i - 1]} then ${value}`] : [])),
    };
  };
}

/** Saves take a while in both directions, so that every moment of one is seen. */
const slowSaves = (page: Page, wait: number) => page.route("**/api/documents/*/sync", async (route) => {
  await new Promise((resolve) => setTimeout(resolve, wait));
  const response = await route.fetch();
  await new Promise((resolve) => setTimeout(resolve, wait));
  await route.fulfill({ response }).catch(() => {});
});

async function twoChapters(api: Api) {
  const { id } = await api.createBook("Steady numbers");
  const [first] = await api.tree(id);
  await api.write(first.id, prose(300));
  const second = await api.addNode(id, { title: "Other" });
  await api.write(second.id, prose(500, 3));
  const [one, two] = (await api.tree(id)).map((node) => node.wordCount);
  return { id, first: first.id, second: second.id, one, two };
}

for (const { speed, wait, slower } of [{ speed: "an ordinary", wait: 250, slower: 1 }, { speed: "a slow", wait: 1_500, slower: 4 }]) {
  test(`the numbers never go down while text is typed and saved, on ${speed} connection and computer`, async ({ page, context, api }) => {
    test.setTimeout(120_000);
    const { id, first, one, two } = await twoChapters(api);
    await openBook(page, id, first);
    await openTool(page, "Goals");
    await expect(page.getByRole("rowheader", { name: "Today" })).toBeVisible();
    await toEnd(page);
    await slowSaves(page, wait);
    await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: slower });
    const numbers = await watchNumbers(page);
    await page.keyboard.type(` ${"rain came in off the water ".repeat(16)}`, { delay: 45 });
    await expect.poll(async () => (await api.tree(id))[0].wordCount, { timeout: 30_000 }).toBe(one + 96);
    await page.waitForTimeout(2 * wait + 2_000);
    const { drops, last } = await numbers();
    expect(drops).toEqual([]);
    const all = one + two + 96;
    // Everything here was written today.
    expect(last).toEqual({ book: all, list: all, "Chapter 1": one + 96, "Chapter 2": two, today: all });
  });
}

test("the numbers never go down while switching quickly between two chapters", async ({ page, context, api }) => {
  test.setTimeout(120_000);
  const { id, first, one, two } = await twoChapters(api);
  await openBook(page, id, first);
  await slowSaves(page, 250);
  await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const numbers = await watchNumbers(page);
  const go = (chapter: 1 | 2) => row(page, new RegExp(`^Chapter ${chapter}`)).click();
  for (let i = 0; i < 4; i++) {
    for (const chapter of [1, 2] as const) {
      await go(chapter);
      await expect(page.getByRole("textbox", { name: new RegExp(`^Chapter ${chapter}`) })).toBeVisible();
      await toEnd(page);
      await page.keyboard.type(" more words", { delay: 30 });
    }
  }
  for (let i = 0; i < 12; i++) await go(i % 2 ? 1 : 2);
  await expect.poll(async () => (await api.tree(id)).map((node) => node.wordCount), { timeout: 30_000 }).toEqual([one + 8, two + 8]);
  await page.waitForTimeout(2_000);
  const { drops, last } = await numbers();
  expect(drops).toEqual([]);
  expect(last).toEqual({ book: one + two + 16, list: one + two + 16, "Chapter 1": one + 8, "Chapter 2": two + 8 });
});

test("only the primary draft counts while switching quickly between drafts", async ({ page, context, api }) => {
  test.setTimeout(120_000);
  const { id, first, one, two } = await twoChapters(api);
  const second = await api.call<Draft>("POST", `/api/nodes/${first}/drafts`, { name: "Second draft" });
  await api.write(second.id, prose(60, 9));
  await openBook(page, id, first);
  await slowSaves(page, 250);
  await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const numbers = await watchNumbers(page);
  const go = async (draft: "First draft" | "Second draft") => {
    await page.getByRole("button", { name: /^Draft: / }).click();
    await page.getByRole("menuitem", { name: new RegExp(`^${draft}`) }).or(page.getByRole("menuitemradio", { name: new RegExp(`^${draft}`) })).first().click();
    await expect(page.getByRole("button", { name: `Draft: ${draft}. Choose another draft` })).toBeVisible();
  };
  for (let i = 0; i < 4; i++) {
    for (const draft of ["Second draft", "First draft"] as const) {
      await go(draft);
      await toEnd(page);
      await page.keyboard.type(" more words", { delay: 30 });
    }
  }
  await expect.poll(async () => (await api.tree(id)).map((node) => node.wordCount), { timeout: 30_000 }).toEqual([one + 8, two]);
  expect((await api.text(second.id)).match(/ more words/g)).toHaveLength(4);
  await page.waitForTimeout(2_000);
  const { drops, last } = await numbers();
  expect(drops).toEqual([]);
  expect(last).toEqual({ book: one + two + 8, list: one + two + 8, "Chapter 1": one + 8, "Chapter 2": two });
});
