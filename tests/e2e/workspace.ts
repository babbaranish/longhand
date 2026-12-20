import type { Locator, Page } from "@playwright/test";
import { expect, type Api } from "./fixtures";

/** The text box is named after its chapter: "Chapter 1" or "Chapter 1, The Salt Road". */
export const manuscript = (page: Page) => page.getByRole("textbox", { name: /^Chapter \d/ });
/** The text page. It stays in the document, hidden, while #view shows the outline, an entry or a comparison. */
export const textPage = (page: Page) => page.locator("#page");
export const row = (page: Page, name: string | RegExp) => page.getByRole("treeitem", { name });
/** What saving looks like while the server cannot be reached, for the tests that cause it. */
export const UNREACHABLE = /Failed to load resource: net::ERR_(FAILED|INTERNET_DISCONNECTED|NETWORK_CHANGED)/;

export async function openBook(page: Page, projectId: string, nodeId?: string) {
  await page.goto(`/projects/${projectId}${nodeId ? `?node=${nodeId}` : ""}`);
  await expect(manuscript(page)).toBeVisible();
}

/** Puts the caret after the last letter. */
export async function toEnd(page: Page) {
  await manuscript(page).focus();
  await page.keyboard.press("Meta+ArrowDown");
}

/** "Saved automatically" or "Saved manually". The status keeps an invisible copy of its longest words, which does not count. */
export const savedStatus = (page: Page) =>
  page.getByText(/^Saved (automatically|manually)$/).filter({ visible: true }).first();

/** The screen says saved, and the server really has this text. The id is the draft's: for a first draft, the chapter's. */
export async function expectSaved(page: Page, api: Api, nodeId: string, text: string, timeout = 10_000) {
  await expect.poll(() => api.text(nodeId), { timeout }).toBe(text);
  await expect(savedStatus(page)).toBeVisible({ timeout });
}

/** The Undo in the message that says this, not the one in the toolbar. */
export const undoIn = (page: Page, message: string) =>
  page.locator("[popover]").filter({ hasText: message }).getByRole("button", { name: "Undo", exact: true });

/** Closes the tab as a person does: when Chrome asks whether to leave, the answer is yes. */
export async function closeTab(page: Page) {
  page.on("dialog", (dialog) => void dialog.accept());
  const closed = page.waitForEvent("close");
  await page.close({ runBeforeUnload: true });
  await closed;
}

export const blocks = (page: Page) =>
  manuscript(page).evaluate((element) => Array.from(element.children, (child) => child.textContent ?? ""));

/**
 * Opens a panel: from the top bar on a wide window, from its menu on a tablet, and on a phone from the bar at the bottom,
 * the search button or "More". Outline has no panel, it takes the place of the page.
 */
export async function openTool(page: Page, name: string) {
  const visible = (role: "button" | "menuitem", label: string, inside: Page | Locator = page) =>
    inside.getByRole(role, { name: label, exact: true }).filter({ visible: true });
  const bar = visible("button", name, page.getByRole("group", { name: "Tools" }));
  const menu = visible("button", "Tools and book details");
  const bottom = page.getByRole("navigation", { name: "Book" });
  await expect(page.getByRole("group", { name: "Tools" }).or(menu).or(bottom).filter({ visible: true }).first()).toBeVisible();
  if (await bar.isVisible()) await bar.click();
  else if (await menu.isVisible()) {
    await menu.click();
    await visible("menuitem", name).click();
  } else if (name === "Search") await visible("button", name, page.getByRole("banner")).click();
  else if (await visible("button", name, bottom).isVisible()) await visible("button", name, bottom).click();
  else {
    await visible("button", "More", bottom).click();
    await visible("button", name, page.getByRole("dialog", { name: "More" })).click();
  }
  if (name === "Outline") await expect(page.locator("#view")).toBeVisible();
  else await expect(page.getByRole("heading", { name, exact: true, level: 2 })).toBeVisible();
}

/** Closes the open panel or drawer. */
export async function closeTool(page: Page) {
  await page.locator("#tools, dialog[open]").getByRole("button", { name: "Close", exact: true }).click();
}

/** Shows the list of chapters, which is a drawer on a phone or tablet, and returns it. */
export async function openChapters(page: Page) {
  const tree = page.getByRole("tree", { name: "Chapters" });
  if (!(await tree.isVisible())) await page.getByRole("button", { name: "Chapters", exact: true }).filter({ visible: true }).click();
  await expect(tree).toBeVisible();
  return tree;
}
