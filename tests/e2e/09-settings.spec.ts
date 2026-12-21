import type { Page } from "@playwright/test";
import { DEFAULT_PREFERENCES, type Preferences } from "@/lib/types";
import { expect, test, type Api } from "./fixtures";
import { openBook } from "./workspace";

const LIGHT = "rgb(220, 227, 228)";
const DARK = "rgb(18, 25, 34)";
const background = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const saved = (api: Api) => api.call<Preferences>("GET", "/api/preferences");

test("light, dark and system themes hold from the first paint after a reload", async ({ page, api }) => {
  // Notes the colour at every frame from the moment there is a body, so one wrong frame is enough to fail.
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { seen: string[] }).seen = seen;
    const note = () => {
      if (document.body) seen.push(getComputedStyle(document.body).backgroundColor);
      if (performance.now() < 1500) requestAnimationFrame(note);
    };
    note();
  });
  const firstFrames = async () => {
    await page.reload();
    await page.waitForTimeout(800);
    return [...new Set(await page.evaluate(() => (window as unknown as { seen: string[] }).seen))]
      // Before the stylesheet arrives nothing is painted yet.
      .filter((colour) => colour !== "rgba(0, 0, 0, 0)");
  };
  await api.startFresh();
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/settings");
  expect(await background(page)).toBe(LIGHT);

  await page.getByLabel("Dark", { exact: true }).check();
  expect(await background(page)).toBe(DARK);
  await expect.poll(async () => (await saved(api)).theme).toBe("dark");
  expect(await firstFrames()).toEqual([DARK]);

  await page.getByLabel("Light", { exact: true }).check();
  await expect.poll(async () => (await saved(api)).theme).toBe("light");
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await firstFrames()).toEqual([LIGHT]);

  await page.getByLabel("Match my device").check();
  await expect.poll(async () => (await saved(api)).theme).toBe("system");
  expect(await firstFrames()).toEqual([DARK]);
  await page.emulateMedia({ colorScheme: "light" });
  expect(await background(page)).toBe(LIGHT);
});

test("font, size, toolbar, goal and shortcuts are kept after a reload", async ({ page, api }) => {
  await api.startFresh();
  await page.goto("/settings");
  await page.getByLabel("Font").selectOption("Typewriter");
  await page.getByLabel("Text size").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.getByRole("switch", { name: "Strikethrough" }).click();
  await page.getByRole("button", { name: "Move up, Italic" }).click();
  await page.getByLabel("Words a day").fill("750");
  await page.getByLabel("Words a day").press("Enter");
  await page.getByRole("button", { name: "Change the shortcut for New chapter" }).click();
  await page.keyboard.press("Meta+Shift+J");

  await expect.poll(() => saved(api)).toMatchObject({
    editorFont: "typewriter", fontSize: 21, dailyGoal: 750, shortcuts: { newChapter: "Mod-Shift-j" },
  });
  const { toolbar } = await saved(api);
  expect(toolbar).not.toContain("strike");
  expect(toolbar.indexOf("italic")).toBe(toolbar.indexOf("bold") - 1);

  await page.reload();
  await expect(page.getByLabel("Font")).toHaveValue("typewriter");
  await expect(page.getByLabel("Text size")).toHaveValue("21");
  await expect(page.getByRole("switch", { name: "Strikethrough" })).not.toBeChecked();
  await expect(page.getByLabel("Words a day")).toHaveValue("750");
  await expect(page.getByText("⌘⇧J")).toBeVisible();
});

test("a shortcut that is taken is refused, and reset brings the defaults back", async ({ page, api }) => {
  await api.startFresh();
  await page.goto("/settings");
  await page.getByRole("button", { name: "Change the shortcut for New chapter" }).click();
  await page.keyboard.press("Meta+f");
  await expect(page.getByText("⌘F is already used for Search.")).toBeVisible();
  expect((await saved(api)).shortcuts).toEqual(DEFAULT_PREFERENCES.shortcuts);
  await page.getByRole("button", { name: "Change the shortcut for Focus mode" }).click();
  await page.keyboard.press("F8");
  await expect.poll(async () => (await saved(api)).shortcuts.focusMode).toBe("F8");
  await page.getByRole("button", { name: "Reset shortcuts" }).click();
  await expect.poll(async () => (await saved(api)).shortcuts).toEqual(DEFAULT_PREFERENCES.shortcuts);
});

test("a setting the server does not take is put back and says so", async ({ page, api, allowed }) => {
  await api.startFresh();
  allowed.push(/Failed to load resource.* 500 /);
  await page.goto("/settings");
  await page.route("**/api/preferences", (route) =>
    route.fulfill({ status: 500, json: { error: { code: "server", message: "Something went wrong on the server." } } }),
  );
  await page.getByLabel("Dark", { exact: true }).click();
  await expect(page.locator("[data-reason]")).toHaveText("Could not save that change, so it was undone. Try again.");
  await expect(page.getByLabel("Match my device")).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
});

test("new recovery codes are shown once", async ({ page, api }) => {
  await api.startFresh();
  await page.goto("/settings");
  await page.getByRole("button", { name: "Make new recovery codes" }).click();
  const dialog = page.getByRole("dialog", { name: "Make new recovery codes" });
  await expect(dialog.getByText("Your current recovery codes will stop working")).toBeVisible();
  // Cancelled, because the recovery code test needs the codes from setup.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
});

// A difference React does not expect is a console error, which fails any test here.
test("shortcuts show this computer's symbols, whatever the server runs on", async ({ page }) => {
  const sent = await (await page.request.get("/settings")).text();
  expect(sent).toContain("Ctrl+");
  expect(sent).not.toContain("\u2318");
  await page.goto("/settings");
  await expect(page.locator("main")).toContainText("\u2318");
  await expect(page.locator("main")).not.toContainText("Ctrl+");
  await page.reload();
  await expect(page.locator("main")).toContainText("\u2318");
});

test("a browser without the theme cookie gets the saved theme, and paints it first the next time", async ({ openBrowser, api }) => {
  await api.call("PATCH", "/api/preferences", { theme: "dark" });
  const context = await openBrowser({ colorScheme: "light" });
  await context.clearCookies({ name: "theme" });
  const page = await context.newPage();
  const answer = await page.goto("/");
  expect(await answer!.text()).not.toContain('data-theme="dark"');
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect.poll(async () => (await context.cookies()).find(({ name }) => name === "theme")?.value).toBe("dark");
  // What the server sends is what is painted first, so it has to be dark before any script runs.
  const next = await page.reload();
  expect(await next!.text()).toContain('data-theme="dark"');
  await expect(html).toHaveAttribute("data-theme", "dark");
});

test("every section can be reached from its link, on a wide window and on a phone", async ({ page, api, openBrowser }) => {
  await api.startFresh();
  const phone = await (await openBrowser({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })).newPage();
  for (const each of [page, phone]) {
    await each.goto("/settings");
    const links = each.getByRole("navigation", { name: "Sections" }).filter({ visible: true }).getByRole("link");
    await expect(links).toHaveText(["Appearance", "Writing", "Backup", "Toolbar", "Shortcuts", "Writing checks", "Daily goal", "Security"]);
    for (const name of await links.allInnerTexts()) {
      await links.filter({ hasText: new RegExp(`^${name}$`) }).click();
      const heading = each.getByRole("region", { name, exact: true }).getByRole("heading", { level: 2 });
      await expect(heading).toBeInViewport({ ratio: 1 });
      // Not under the bar that stays at the top on a phone.
      await expect.poll(() => heading.evaluate((element) => {
        const { left, top } = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(left + 4, top + 4));
      }), { message: name }).toBe(true);
    }
  }
});

test("the toolbar, its order and a new shortcut are the ones in the book", async ({ page, api }) => {
  const { id } = await api.createBook("My toolbar");
  await page.goto("/settings");
  const toolbar = page.getByRole("region", { name: "Toolbar", exact: true });
  const up = toolbar.getByRole("button", { name: "Move up, Italic" });
  // With the keys, all the way to the top, where the focus goes on to the other button.
  await up.focus();
  for (let step = 0; step < 4; step++) await page.keyboard.press("Enter");
  await expect(toolbar.getByRole("button", { name: "Move down, Italic" })).toBeFocused();
  await expect(up).toBeDisabled();
  await toolbar.getByRole("switch", { name: "Underline" }).press("Space");
  await page.getByRole("button", { name: "Change the shortcut for Focus mode" }).press("Enter");
  // Looking for another key does not save anything, and Escape keeps the old one.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Change the shortcut for Focus mode" }).press("Enter");
  await page.keyboard.press("F8");
  await expect.poll(async () => (await saved(api)).shortcuts.focusMode).toBe("F8");
  await expect.poll(async () => (await saved(api)).toolbar[0]).toBe("italic");

  await openBook(page, id);
  const buttons = await page.getByRole("toolbar").getByRole("button").evaluateAll((all) => all.map((each) => each.getAttribute("aria-label")));
  expect(buttons[0]).toBe("Italic");
  expect(buttons).not.toContain("Underline");
  await page.keyboard.press("F8");
  await expect(page.getByRole("button", { name: "Leave focus mode" })).toBeVisible();
});

test("words a day takes only a whole number, says so, and can be sent again", async ({ page, api }) => {
  await api.startFresh();
  await page.goto("/settings");
  const words = page.getByLabel("Words a day");
  for (const wrong of ["12.5", "100001", "-5", ""]) {
    await words.fill(wrong);
    await words.press("Enter");
    await expect(words).toHaveAttribute("aria-invalid", "true");
    await expect(words).toHaveAccessibleDescription(/^Enter a whole number from 0 to 100,000\./);
    expect((await saved(api)).dailyGoal).toBe(DEFAULT_PREFERENCES.dailyGoal);
  }
  await words.fill("0");
  await words.press("Enter");
  await expect(words).not.toHaveAttribute("aria-invalid");
  await expect.poll(async () => (await saved(api)).dailyGoal).toBe(0);
  await expect(page.getByRole("switch", { name: "Pause the daily goal" })).toHaveCount(0);
});
