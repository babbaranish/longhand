import type { Page } from "@playwright/test";
import { SCREENS_DIR } from "./env";
import { expect, SIGNED_OUT, test, type Api } from "./fixtures";
import { prose } from "./prose";
import { closeTool, manuscript, openBook, openChapters, openTool } from "./workspace";

const TOOLS = ["Drafts", "Search", "Checks", "Versions", "Characters", "Comments", "Notes", "Goals"];

async function exampleBook(api: Api) {
  const { id } = await api.createBook("The Salt Road", {
    subtitle: "A Story of the Coast", genre: "Historical", status: "drafting", targetWords: 8_000, cloth: "oxblood",
    synopsis: "Two sisters walk north along the coast in the winter of 1911. Only one of them means to come back.",
    frontMatter: { author: "Test Writer" },
  });
  const [first] = await api.tree(id);
  await api.call("PATCH", `/api/nodes/${first.id}`, { title: "Low Water" });
  await api.write(first.id, ["She recieved the letter on the the first day of the storm.", ...prose(900)]);
  const part = await api.addNode(id, { kind: "part", title: "The North" });
  for (const [title, words] of [["A Lamp in the Window", 2_400], ["What the Captain Knew and Would Not Say", 1_300], ["", 300]] as const) {
    const chapter = await api.addNode(id, { title, parentId: part.id });
    await api.write(chapter.id, prose(words, words));
  }
  await api.call("POST", `/api/documents/${first.id}/versions`, { name: "Before the rewrite" });
  await api.addNode(id, { kind: "plot", title: "The lamp goes out", parentId: part.id });
  const draft = await api.call<{ id: string }>("POST", `/api/nodes/${first.id}/drafts`, { name: "Told by Marta", copyOf: first.id });
  const character = await api.call<{ id: string }>("POST", "/api/entries", { kind: "character", projectId: id, title: "Ines Duarte", data: { role: "Lighthouse keeper" } });
  const note = await api.call<{ id: string }>("POST", "/api/entries", { kind: "note", projectId: id, title: "Tide tables", body: "High water at six.", tags: ["sea"], pinned: true });
  return { id, first: first.id, draft: draft.id, character: character.id, note: note.id };
}

/** Nothing may be wider than the window, neither the page nor the part that scrolls the text. */
async function shoot(page: Page, name: string, fullPage = false) {
  await page.screenshot({ path: `${SCREENS_DIR}/${name}.png`, fullPage, animations: "disabled" });
  const widths = await page.evaluate(() => {
    const whole = [document.documentElement, document.body].map(({ tagName, scrollWidth, clientWidth }) => ({ tagName, over: scrollWidth - clientWidth }));
    const text = ["page", "view"].map((id) => document.getElementById(id)).find((main) => main?.checkVisibility());
    if (!text) return whole;
    // The page cuts off what is too wide, so look for something visible that would be cut. Hidden tooltips do not count,
    // nor does a row made to scroll sideways, such as the toolbar on a phone.
    const scrolls = (element: Element | null): boolean =>
      element !== null && element !== text && (/auto|scroll/.test(getComputedStyle(element).overflowX) || scrolls(element.parentElement));
    const edge = text.getBoundingClientRect().left + text.clientWidth;
    const rights = [...text.querySelectorAll("*")]
      .filter((element) => element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !scrolls(element.parentElement))
      .map((element) => element.getBoundingClientRect()).filter(({ width }) => width > 1).map(({ right }) => Math.round(right - edge));
    return [...whole, { tagName: "the text page", over: Math.max(0, ...rights) }];
  });
  for (const { tagName, over } of widths) expect.soft(over, `${name}: ${tagName} is wider than the window`).toBeLessThanOrEqual(0);
}

for (const scheme of ["light", "dark"] as const) {
  for (const [width, height] of [[1440, 900], [390, 844], [360, 740]]) {
    const at = `${scheme}-${width}`;
    test.describe(at, () => {
      test.use({ viewport: { width, height }, colorScheme: scheme });

      test(`signed-out screens, ${at}`, async ({ openBrowser }) => {
        const page = await (await openBrowser({ storageState: SIGNED_OUT, viewport: { width, height }, colorScheme: scheme })).newPage();
        await page.goto("/sign-in");
        await shoot(page, `sign-in-${at}`);
        await page.goto("/recover");
        await shoot(page, `recover-${at}`);
      });

      test(`shelf, settings and details, ${at}`, async ({ page, api }) => {
        await page.goto("/");
        await expect(page.getByRole("button", { name: /Start (your first|a new) book/ })).toBeVisible();
        await shoot(page, `shelf-empty-${at}`);
        await page.getByRole("button", { name: /Start (your first|a new) book/ }).click();
        await shoot(page, `new-book-${at}`);
        const { id } = await exampleBook(api);
        const shelf = [
          ["Winter Harbour", "navy"], ["A Quiet Orchard", "ochre"], ["Letters to Nobody in Particular, and Other Small Failures", "plum"],
          ["Ash", "slate"],
        ];
        for (const [i, [title, cloth]] of shelf.entries()) {
          const book = await api.createBook(title, { cloth, targetWords: i % 2 ? 40_000 : null });
          await api.write((await api.tree(book.id))[0].id, prose(1_500 * (i + 1), i + 1));
        }
        await page.goto("/");
        await expect(page.getByRole("link", { name: "The Salt Road" })).toBeVisible();
        await shoot(page, `covers-${at}`);
        await page.getByRole("button", { name: "Shelf", exact: true }).click();
        await expect(page.getByRole("button", { name: /^The Salt Road\. / })).toBeVisible();
        await shoot(page, `shelf-books-${at}`);
        await page.getByRole("button", { name: /^The Salt Road\. / }).click();
        await expect(page.getByRole("region", { name: "About The Salt Road" })).toBeVisible();
        await page.waitForTimeout(500);
        await shoot(page, `shelf-open-book-${at}`);
        await page.goto("/settings");
        await expect(page.getByText(/^Added /)).toBeVisible();
        await shoot(page, `settings-${at}`, true);
        await page.goto(`/projects/${id}/details`);
        await expect(page.getByLabel("Synopsis")).toBeVisible();
        await expect(page.getByLabel("Synopsis")).toHaveValue(/^Two sisters/);
        await shoot(page, `details-${at}`, true);
        await page.goto("/projects/00000000-0000-4000-8000-000000000000");
        await shoot(page, `missing-book-${at}`);
      });

      test(`workspace and every panel, ${at}`, async ({ page, api }) => {
        test.setTimeout(120_000);
        const { id, first, draft, character, note } = await exampleBook(api);
        await openBook(page, id, first);
        await expect(page.locator(".manuscript p").nth(3)).toBeAttached();
        // Before the first key or click, so that a toolbar left off until then fails here.
        await expect.soft(page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: "Bold" })).toBeEnabled({ timeout: 4_000 });
        await shoot(page, `workspace-${at}`);
        if (width !== 360) {
          await page.locator(".check-spelling", { hasText: "recieved" }).click({ timeout: 30_000 });
          await expect(page.getByRole("group", { name: "Suggestions for recieved" })).toBeVisible();
          await page.waitForTimeout(250);
          await shoot(page, `check-card-${at}`);
          await page.keyboard.press("Escape");
        }
        // A comment is part of the text, so it has to be made in the editor.
        await manuscript(page).focus();
        await page.keyboard.press("Meta+ArrowUp");
        await page.waitForTimeout(200);
        for (let i = 0; i < 4; i++) await page.keyboard.press("Alt+Shift+ArrowRight");
        await page.keyboard.press("Meta+Alt+a");
        await page.getByLabel("New comment").fill("Is this the right day?");
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await expect(page.locator(".comment").first()).toBeVisible();
        await closeTool(page);
        for (const tool of TOOLS) {
          await openTool(page, tool);
          if (tool === "Checks") await expect(page.getByRole("button", { name: "Turn off this rule" }).first()).toBeVisible({ timeout: 30_000 });
          if (tool === "Search") {
            await page.getByRole("searchbox", { name: "Find" }).fill("the storm");
            await expect(page.getByText("1 of 1")).toBeVisible();
          }
          if (tool === "Comments") await expect(page.getByText("Is this the right day?")).toBeVisible();
          if (tool === "Versions") await expect(page.getByRole("button", { name: /^Before the rewrite/ })).toBeVisible();
          if (tool === "Goals") await expect(page.getByRole("heading", { name: "Words written" })).toBeVisible();
          if (tool === "Characters") await expect(page.getByRole("button", { name: /Ines Duarte/ })).toBeVisible();
          if (tool === "Notes") await expect(page.getByRole("button", { name: /Tide tables/ })).toBeVisible();
          await page.waitForTimeout(250);
          await shoot(page, `workspace-${tool.toLowerCase()}-${at}`);
          await closeTool(page);
        }
        if (width < 1024) {
          await openChapters(page);
          await page.waitForTimeout(250);
          await shoot(page, `workspace-chapters-${at}`);
          await closeTool(page);
        }
        for (const [name, query, ready] of [
          ["outline", "outline", page.getByRole("heading", { name: "Outline", exact: true })],
          ["character", `character&entry=${character}`, page.getByRole("heading", { name: "Ines Duarte", exact: true })],
          ["note", `note&entry=${note}`, page.getByRole("heading", { name: "Tide tables", exact: true })],
          ["compare", `compare&left=${first}&right=${draft}`, page.locator("#view .manuscript").first()],
        ] as const) {
          await page.goto(`/projects/${id}?node=${first}&view=${query}`);
          await expect(ready).toBeVisible();
          await shoot(page, `workspace-${name}-${at}`);
        }
        await openBook(page, id, first);
        await page.keyboard.press("Meta+Shift+f");
        await expect(page.getByRole("button", { name: "Leave focus mode" })).toBeVisible();
        await shoot(page, `focus-mode-${at}`);
      });
    });
  }
}
