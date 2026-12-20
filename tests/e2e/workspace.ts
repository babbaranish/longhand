import type { Page } from "@playwright/test";
import { expect, type Api } from "./fixtures";

/** The text box is named after its chapter: "Chapter 1" or "Chapter 1, The Salt Road". */
export const manuscript = (page: Page) => page.getByRole("textbox", { name: /^Chapter \d/ });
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

/** The screen says saved, and the server really has this text. */
export async function expectSaved(page: Page, api: Api, nodeId: string, text: string, timeout = 10_000) {
  await expect.poll(() => api.text(nodeId), { timeout }).toBe(text);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible({ timeout });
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

/** Opens a panel from the top bar. On a phone the buttons are in a menu and the panel is a drawer. */
export async function openTool(page: Page, name: string) {
  const button = page.getByRole("group", { name: "Tools" }).getByRole("button", { name, exact: true });
  if (await button.isVisible()) await button.click();
  else {
    await page.getByRole("button", { name: "Tools and book details" }).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  }
  await expect(page.getByRole("heading", { name, exact: true, level: 2 })).toBeVisible();
}

export async function closeTool(page: Page) {
  await page.getByRole("button", { name: "Close" }).click();
}
