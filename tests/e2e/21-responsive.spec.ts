import type { BrowserContextOptions, Page } from "@playwright/test";
import { expect, test, type Api } from "./fixtures";
import { prose } from "./prose";
import { closeTool, manuscript, openBook, openChapters, openTool, row, textPage, toEnd } from "./workspace";

/** What has to hold on every screen. Runs in the page and says what does not. */
function broken(touch: boolean): string[] {
  const found: string[] = [];
  const layer = [...document.querySelectorAll("dialog:modal, [role=menu]:popover-open")].pop() ?? document.body;
  const say = (what: string, element: Element) => {
    const name = element.getAttribute("aria-label") ?? element.textContent ?? "";
    found.push(`${what}: <${element.tagName.toLowerCase()}> "${name.replace(/\s+/g, " ").trim().slice(0, 50)}"`);
  };
  const style = (element: Element) => getComputedStyle(element);
  const seen = [...layer.querySelectorAll("*")].filter((element) => {
    const { width, height } = element.getBoundingClientRect();
    return width > 1 && height > 1 && !element.closest("svg *, .sr-only") && element.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  });

  const page = document.documentElement;
  if (page.scrollWidth > page.clientWidth) say(`the page is ${page.scrollWidth - page.clientWidth}px too wide`, page);
  if (document.getElementById("page") && page.scrollHeight > innerHeight + 1) say("the whole workspace scrolls", page);
  // A row made to scroll sideways, such as the toolbar on a phone, may go on past the edge.
  const slides = (element: Element | null): boolean =>
    element !== null && (/auto|scroll/.test(style(element).overflowX) || slides(element.parentElement));
  const past = seen.filter((element) => {
    const { left, right } = element.getBoundingClientRect();
    return (left < -1 || right > innerWidth + 1) && !slides(element.parentElement);
  });
  past.slice(0, 3).forEach((element) => say("past the edge", element));

  for (const element of seen) {
    const words = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim());
    if (words && parseFloat(style(element).fontSize) < 12) say("text under 12px", element);
    if (words && style(element).overflowX !== "visible" && style(element).textOverflow !== "ellipsis" && element.scrollWidth > element.clientWidth + 1) {
      say("words cut off", element);
    }
  }

  const controls = seen.filter((element) => element.matches("button, a[href], input, select, textarea, [role=treeitem]") && !element.closest(".manuscript"));
  for (const element of controls) {
    const field = element as HTMLInputElement;
    const labels = [...(field.labels ?? [])].map((label) => label.textContent).join("");
    const by = (element.getAttribute("aria-labelledby") ?? "").split(" ").map((id) => id && document.getElementById(id)?.textContent).join("");
    if (!(element.getAttribute("aria-label") || by || labels || (field.matches("input, select, textarea") ? "" : element.textContent))?.trim()) say("no name", element);
    if (!touch) continue;
    const typed = element.matches("input:not([type=checkbox], [type=radio], [type=range], [type=file]), select, textarea");
    if (typed && parseFloat(style(element).fontSize) < 16) say("field text under 16px", element);
    if (style(element).display === "inline" || element.matches("input") || field.disabled) continue;
    const { left, top, width, height } = element.getBoundingClientRect();
    // Some are larger to the finger than they look.
    const hit = (x: number, y: number) => element.contains(document.elementFromPoint(left + width / 2 + x, top + height / 2 + y));
    if ((width < 43.5 && !(hit(-20, 0) && hit(20, 0))) || (height < 43.5 && !(hit(0, -20) && hit(0, 20)))) {
      say(`only ${Math.round(width)} by ${Math.round(height)} to touch`, element);
    }
  }

  const headings = [...layer.querySelectorAll("h1, h2, h3, h4")].filter((heading) => heading.checkVisibility({ visibilityProperty: true }) && !heading.closest(".manuscript"));
  headings.reduce((last, heading) => {
    const level = Number(heading.tagName[1]);
    if (last && level > last + 1) say(`a heading jumps from ${last} to ${level}`, heading);
    return level;
  }, 0);
  if (layer === document.body && headings.filter(({ tagName }) => tagName === "H1").length !== 1) say("not exactly one main heading", page);
  const ids = [...document.querySelectorAll("[id]")].map(({ id }) => id);
  new Set(ids.filter((id, i) => ids.indexOf(id) !== i)).forEach((id) => found.push(`the id ${id} is used twice`));
  return found;
}

const phone = (width: number, height: number): BrowserContextOptions => ({
  viewport: { width, height }, screen: { width, height }, isMobile: true, hasTouch: true,
});

const LONG = "What the Captain Knew and Would Not Say to Anybody Who Asked Him About the Winter of 1911";

async function longBook(api: Api) {
  const { id } = await api.createBook("The Extraordinary and Improbable Circumnavigation of the Salt Road", { targetWords: 40_000 });
  const [first] = await api.tree(id);
  await api.call("PATCH", `/api/nodes/${first.id}`, { title: LONG, description: "The letter comes.", status: "done" });
  await api.write(first.id, prose(400));
  const act = await api.addNode(id, { kind: "act", title: "Everything That Was Promised and Then Forgotten" });
  const chapters = [first.id];
  for (let i = 0; i < 22; i++) chapters.push((await api.addNode(id, { title: i ? `Chapter about the sea ${i}` : "Donaudampfschifffahrtselektrizitätenhauptbetriebswerk", parentId: act.id })).id);
  await api.addNode(id, { kind: "plot", title: "The button is real gold", parentId: act.id });
  const draft = await api.call<{ id: string }>("POST", `/api/nodes/${first.id}/drafts`, { name: "Told by Marta instead, from the beginning", copyOf: first.id });
  const entry = (kind: string, title: string, data: object) =>
    api.call<{ id: string }>("POST", "/api/entries", { kind, projectId: id, title, body: "She keeps the lamp.", tags: ["family"], data });
  const character = await entry("character", "Marta Duarte de Albuquerque e Vasconcelos", { role: "The sister who leaves" });
  const note = await entry("note", "Supercalifragilisticexpialidociousantidisestablishmentarianism", { category: "Idea" });
  await api.call("POST", "/api/goals", { kind: "milestone", projectId: id, title: "Send the first three chapters", dueOn: "2099-01-01" });
  return { id, first: first.id, chapters, draft: draft.id, character: character.id, note: note.id };
}

for (const [name, options] of Object.entries({
  "small phone": phone(320, 640),
  "phone held sideways": phone(844, 390),
  tablet: phone(768, 1024),
  "laptop at 200% zoom": { viewport: { width: 640, height: 400 } },
  laptop: { viewport: { width: 1280, height: 800 } },
} satisfies Record<string, BrowserContextOptions>)) {
  test(`every screen fits: ${name}`, async ({ api, openBrowser }) => {
    test.setTimeout(120_000);
    const book = await longBook(api);
    const page = await (await openBrowser(options)).newPage();
    const touch = "hasTouch" in options;
    const check = (where: string) => expect.soft(async () => expect(await page.evaluate(broken, touch), where).toEqual([])).toPass({ timeout: 3_000 });

    await page.goto("/");
    await expect(page.getByRole("link", { name: /Circumnavigation/ })).toBeVisible();
    await check("library");
    await page.getByRole("button", { name: "New book" }).click();
    await check("new book");
    for (const [path, ready] of [["/settings", page.getByText(/^Added /).first()], [`/projects/${book.id}/details`, page.getByLabel("Synopsis")]] as const) {
      await page.goto(path);
      await expect(ready).toBeVisible();
      await check(path);
    }

    const at = `/projects/${book.id}?node=${book.first}`;
    for (const [query, ready] of [
      ["&view=outline", page.getByRole("heading", { name: "Outline", exact: true })],
      [`&view=character&entry=${book.character}`, page.getByRole("heading", { name: /^Marta/ })],
      [`&view=note&entry=${book.note}`, page.getByRole("heading", { name: /^Supercali/ })],
      [`&view=compare&left=${book.first}&right=${book.draft}`, page.locator("#view .manuscript").first()],
    ] as const) {
      await page.goto(at + query);
      await expect(ready).toBeVisible();
      await check(query);
      if (query.includes("entry")) {
        await page.getByRole("button", { name: "Edit", exact: true }).click();
        await check(`${query}, editing`);
      }
    }

    await openBook(page, book.id, book.first);
    await check("text");
    for (const tool of ["Drafts", "Search", "Versions", "Characters", "Comments", "Notes", "Goals"]) {
      await openTool(page, tool);
      await check(tool);
      await closeTool(page);
    }
    await openChapters(page);
    await check("chapters");
  });
}

/** Chrome has no keyboard to show here, so the part of the screen that is left is made up. */
async function raiseKeyboard(page: Page, left: number) {
  await page.evaluate((height) => {
    Object.defineProperty(visualViewport, "height", { configurable: true, get: () => height });
    visualViewport!.dispatchEvent(new Event("resize"));
  }, left);
}

test.describe("phone", () => {
  test.use(phone(375, 812));

  test("Back closes what is open before it leaves the book", async ({ page, api }) => {
    const book = await longBook(api);
    await page.goto("/");
    await page.getByRole("link", { name: /Circumnavigation/ }).click();
    await expect(manuscript(page)).toBeVisible();
    const bar = page.getByRole("navigation", { name: "Book" });
    const drawer = page.locator("dialog[open]");
    const address = page.url();

    for (const name of ["Chapters", "Characters", "More"]) {
      await bar.getByRole("button", { name }).click();
      await expect(drawer).toBeVisible();
      await page.goBack();
      await expect(drawer).toHaveCount(0);
      await expect(manuscript(page)).toBeVisible();
      expect(page.url()).toBe(address);
    }
    // From one drawer to the next is still one step.
    await openTool(page, "Goals");
    await page.goBack();
    await expect(drawer).toHaveCount(0);
    await openTool(page, "Search");
    await page.goBack();
    await expect(drawer).toHaveCount(0);

    await bar.getByRole("button", { name: "More" }).click();
    await page.getByRole("button", { name: "Focus mode" }).click();
    await expect(bar).toBeHidden();
    await page.goBack();
    await expect(page.getByRole("button", { name: "Leave focus mode" })).toHaveCount(0);
    await expect(bar).toBeVisible();

    // Closed with its own button, a drawer leaves nothing behind for Back.
    await bar.getByRole("button", { name: "Notes" }).click();
    await closeTool(page);
    await expect(drawer).toHaveCount(0);
    // A chapter picked in the drawer is one step too.
    await openChapters(page);
    await row(page, /Chapter about the sea 21/).click();
    await expect(page).toHaveURL(new RegExp(book.chapters[22]));
    await expect(drawer).toHaveCount(0);
    await page.goBack();
    await expect(page.getByLabel("Title", { exact: true })).toHaveValue(LONG);
    // So is another page.
    await bar.getByRole("button", { name: "More" }).click();
    await page.getByRole("button", { name: "Book details" }).click();
    await expect(page.getByLabel("Synopsis")).toBeVisible();
    await page.goBack();
    await expect(manuscript(page)).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL("/");
  });

  test("Back finds the same draft after another was made primary in the drawer", async ({ page, api }) => {
    const { id } = await api.createBook("Two tellings");
    const [chapter] = await api.tree(id);
    await api.write(chapter.id, ["The first telling."]);
    const next = await api.addNode(id, { title: "Low Water" });
    const second = await api.call<{ id: string }>("POST", `/api/nodes/${chapter.id}/drafts`, { name: "Second" });
    await api.write(second.id, ["The second telling."]);
    await page.goto("/");
    await openBook(page, id, chapter.id);
    const drawer = page.locator("dialog[open]");
    const makePrimary = async (name: string) => {
      await page.getByRole("button", { name: `Actions for ${name}`, exact: true }).filter({ visible: true }).click();
      await page.getByRole("menuitem", { name: "Make primary", exact: true }).filter({ visible: true }).click();
      await expect(drawer).toHaveCount(2);
    };
    const confirm = page.getByRole("button", { name: "Make primary", exact: true }).filter({ visible: true });

    await openTool(page, "Drafts");
    await makePrimary("Second");
    await confirm.click();
    await expect(page).toHaveURL(new RegExp(`draft=${chapter.id}`));
    // Back takes the question away, then the drawer.
    await makePrimary("First draft");
    await page.goBack();
    await expect(drawer).toHaveCount(1);
    await page.goBack();
    await expect(drawer).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`draft=${chapter.id}`));
    await expect(manuscript(page)).toHaveText("The first telling.");

    await openChapters(page);
    await row(page, /Low Water/).click();
    await expect(page).toHaveURL(new RegExp(next.id));
    await page.goBack();
    await expect(manuscript(page)).toHaveText("The first telling.");

    // Also when another draft is opened straight from that drawer.
    await openTool(page, "Drafts");
    await makePrimary("First draft");
    await confirm.click();
    await expect(page).not.toHaveURL(/draft=/);
    await page.getByRole("list", { name: "Drafts", exact: true }).getByRole("button", { name: /^Second/ }).first().click();
    await expect(manuscript(page)).toHaveText("The second telling.");
    await page.goBack();
    await expect(manuscript(page)).toHaveText("The first telling.");
    // The old address, which means the other draft by now, is nowhere below.
    await page.goBack();
    await expect(page).toHaveURL("/");
  });

  test("Back does not return to a chapter deleted in the drawer", async ({ page, api }) => {
    const { id } = await api.createBook("Three trees");
    const [ash] = await api.tree(id);
    await api.call("PATCH", `/api/nodes/${ash.id}`, { title: "Ash" });
    const birch = await api.addNode(id, { title: "Birch" });
    await api.addNode(id, { title: "Cedar" });
    await page.goto("/");
    await openBook(page, id, ash.id);
    await openChapters(page);
    await row(page, /Birch/).click();
    await expect(page).toHaveURL(new RegExp(birch.id));

    await openChapters(page);
    await row(page, /Birch/).getByRole("button", { name: /^Actions for/ }).click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect(row(page, /Birch/)).toHaveCount(0);
    await expect(page).not.toHaveURL(new RegExp(birch.id));
    const address = page.url();
    await page.goBack();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    expect(page.url()).toBe(address);
    await page.goBack();
    await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Ash");
    await expect(page.getByText("not in this book any more")).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL("/");
  });

  test("the bar goes while the keyboard is up, and neither covers the cursor", async ({ page, api }) => {
    const book = await longBook(api);
    await openBook(page, book.id, book.first);
    const bar = page.getByRole("navigation", { name: "Book" });
    const toolbar = page.getByRole("toolbar", { name: "Formatting" });
    const caret = () => page.evaluate(() => getSelection()!.getRangeAt(0).getBoundingClientRect().bottom);
    const top = async () => (await toolbar.boundingBox())!.y;
    await expect(bar).toBeVisible();
    expect((await toolbar.boundingBox())!.y + (await toolbar.boundingBox())!.height).toBeLessThanOrEqual((await bar.boundingBox())!.y + 1);

    await toEnd(page);
    await expect.poll(caret).toBeLessThan(await top());
    await raiseKeyboard(page, 440);
    await expect(bar).toBeHidden();
    await expect.poll(async () => (await toolbar.boundingBox())!.y + (await toolbar.boundingBox())!.height).toBeLessThanOrEqual(441);
    await page.keyboard.type(" And then the lamp went out.");
    await expect.poll(caret).toBeLessThan(await top());
    await raiseKeyboard(page, 812);
    await expect(bar).toBeVisible();
  });

  test("the chapter list opens at the open chapter", async ({ page, api }) => {
    const book = await longBook(api);
    await openBook(page, book.id, book.chapters[20]);
    await openChapters(page);
    await expect(row(page, /Chapter about the sea 19/)).toBeInViewport({ ratio: 1 });
    await expect(row(page, new RegExp(LONG))).not.toBeInViewport();
  });
});

test.describe("phone held sideways", () => {
  test.use(phone(844, 390));
  test("leaves room to write", async ({ page, api }) => {
    const book = await longBook(api);
    await openBook(page, book.id, book.first);
    expect((await textPage(page).boundingBox())!.height).toBeGreaterThan(320);
    await toEnd(page);
    await raiseKeyboard(page, 200);
    await expect(page.getByRole("banner")).toBeHidden();
    await expect.poll(async () => (await textPage(page).boundingBox())!.height).toBeGreaterThan(190);
    await page.keyboard.type(" More.");
    await expect.poll(() => page.evaluate(() => getSelection()!.getRangeAt(0).getBoundingClientRect().bottom)).toBeLessThan(200);
  });
});

test("with only a keyboard: the focus is always somewhere you can see, and Escape closes the top thing", async ({ page, api }) => {
  const book = await longBook(api);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openBook(page, book.id, book.first);
  await openTool(page, "Goals");
  // The panel stays open, and the keyboard starts at the top of the page.
  await page.reload();
  await expect(page.getByRole("button", { name: "Add goal" })).toBeVisible();
  await expect(manuscript(page)).toBeVisible();
  const focus = () => page.evaluate(() => {
    const element = document.activeElement!;
    const { outlineStyle, boxShadow } = getComputedStyle(element);
    const { top, bottom, width } = element.getBoundingClientRect();
    return {
      name: element.getAttribute("aria-label") ?? element.textContent!.trim().slice(0, 40),
      // The text shows a caret instead of a ring.
      ring: outlineStyle !== "none" || boxShadow !== "none" || element.matches(".manuscript, textarea") || !!element.querySelector("input:focus-visible"),
      inSight: width > 0 && bottom > 0 && top < innerHeight,
      lost: element === document.body,
    };
  });
  const names: string[] = [];
  for (let i = 0; i < 45; i++) {
    await page.keyboard.press("Tab");
    const { name, ...state } = await focus();
    // After the last one the focus goes to the browser's own bar, and starts again.
    if (state.lost && i > 30) break;
    expect.soft(state, `Tab ${i + 1}, ${name}`).toEqual({ ring: true, inSight: true, lost: false });
    names.push(name);
  }
  expect(names[0]).toBe("Skip to the text");
  expect(names).toContain("Focus mode");
  expect(names.indexOf("Focus mode")).toBeLessThan(names.indexOf("Title"));

  // A dialog over a panel over the text: one at a time, and the focus goes back to what opened it.
  const add = page.getByRole("button", { name: "Add goal" });
  await add.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Add a goal" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(add).toBeFocused();
  await page.keyboard.press("Meta+Shift+f");
  await expect(page.getByRole("button", { name: "Leave focus mode" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Leave focus mode" })).toHaveCount(0);
  expect((await focus()).lost).toBe(false);
});

test("with reduced motion nothing slides", async ({ page, api }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 375, height: 812 });
  const book = await longBook(api);
  await openBook(page, book.id, book.first);
  await openChapters(page);
  const slow = await page.evaluate(() =>
    [...document.querySelectorAll("*")].filter((element) => getComputedStyle(element).transitionDuration.split(", ").some((time) => parseFloat(time) > 0.001)).length);
  expect(slow).toBe(0);
});
