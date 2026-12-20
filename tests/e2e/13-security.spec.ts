import { statSync } from "node:fs";
import type { BrowserContext, BrowserContextOptions } from "@playwright/test";
import {
  addAuthenticator, expect, loadAccount, saveAccount, SIGNED_OUT, signedInState, signIn, stateFile, test,
} from "./fixtures";
import { closeTab, manuscript, openBook, UNREACHABLE } from "./workspace";

/** A browser with a session of its own, so that signing out leaves the shared one alone. */
async function ownSession(openBrowser: (options?: BrowserContextOptions) => Promise<BrowserContext>) {
  const context = await openBrowser({ storageState: SIGNED_OUT });
  const page = await context.newPage();
  await signIn(page);
  return { context, page };
}

const TEN_MINUTES = 10 * 60_000;

// These end sessions, also the one the other tests share.
test.afterEach(async ({ browser }) => {
  await signedInState(browser);
});

// First in the file, because the others make the shared session young again. On its own it has nothing old to use.
test("a sign-in older than ten minutes needs the passkey again before new recovery codes", async ({ page, openBrowser, allowed, signedIn }) => {
  expect(signedIn).toBe(stateFile);
  test.skip(Date.now() - statSync(stateFile).mtimeMs < TEN_MINUTES + 10_000, "The shared sign-in is not ten minutes old yet.");
  allowed.push(/Failed to load resource.* (401|403) /);
  const make = async (verified: boolean) => {
    const target = verified ? page : await (await openBrowser()).newPage();
    await addAuthenticator(target, loadAccount().passkey, { verified });
    await target.goto("/settings");
    await target.getByRole("button", { name: "Make new recovery codes" }).click();
    const prompt = target.waitForRequest("**/passkey/generate-authenticate-options");
    const dialog = target.getByRole("dialog", { name: "Make new recovery codes" });
    await dialog.getByRole("button", { name: "Make new codes" }).click();
    await prompt;
    return dialog;
  };
  await expect((await make(false)).getByText("Nothing was changed, because you did not confirm it's you.")).toBeVisible();
  const dialog = await make(true);
  await expect(dialog.getByRole("listitem")).toHaveCount(10);
  const recoveryCodes = await dialog.getByRole("listitem").allInnerTexts();
  saveAccount({ ...loadAccount(), recoveryCodes });
  await dialog.getByLabel("I have saved these").check();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Make new recovery codes" }).click();
  await expect(page.getByText(recoveryCodes[0])).toHaveCount(0);
});

test("signing out on other devices ends their sessions and keeps this one", async ({ openBrowser }) => {
  const other = await (await openBrowser()).newPage();
  await other.goto("/");
  await expect(other.getByRole("heading", { name: "Longhand" })).toBeVisible();

  const page = await (await openBrowser({ storageState: SIGNED_OUT })).newPage();
  await signIn(page);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Sign out on other devices" }).click();
  await expect(page.getByText("Signed out everywhere else.")).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL("/settings");
  await other.reload();
  await expect(other).toHaveURL("/sign-in");
});

test("a second passkey can be added, used and removed, which signs the other device out", async ({ openBrowser, allowed }) => {
  allowed.push(/Failed to load resource.* 401 /);
  const page = await (await openBrowser({ storageState: SIGNED_OUT })).newPage();
  const firstDevice = await signIn(page);
  await page.goto("/settings");
  await expect(page.getByRole("button", { name: /^Remove the passkey/ })).toBeDisabled();
  await firstDevice.remove();
  const secondDevice = await addAuthenticator(page);
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await page.getByLabel("Passkey name").fill("Second key");
  await page.getByRole("button", { name: "Save passkey" }).click();
  const remove = page.getByRole("button", { name: "Remove the passkey Second key" });
  await expect(remove).toBeEnabled();

  const [passkey] = await secondDevice.passkeys();
  const other = await (await openBrowser({ storageState: SIGNED_OUT })).newPage();
  await addAuthenticator(other, passkey);
  await other.goto("/sign-in");
  await other.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(other).toHaveURL("/");

  const question = page.getByRole("dialog", { name: "Remove this passkey?" });
  await remove.click();
  await question.getByRole("button", { name: "Keep it" }).click();
  await expect(question).toBeHidden();
  await expect(remove).toBeEnabled();
  await remove.click();
  await question.getByRole("button", { name: "Remove passkey" }).click();
  await expect(remove).toHaveCount(0);
  await other.reload();
  await expect(other).toHaveURL("/sign-in");
  await other.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(other.getByRole("alert").filter({ hasText: "does not know that passkey" })).toBeVisible();
});

test("new recovery codes stay on screen until they are saved", async ({ openBrowser, allowed }) => {
  allowed.push(/Failed to load resource.* 401 /);
  const { page } = await ownSession(openBrowser);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Make new recovery codes" }).click();
  const dialog = page.getByRole("dialog", { name: "Make new recovery codes" });
  await dialog.getByRole("button", { name: "Make new codes" }).click();
  await expect(dialog.getByRole("listitem")).toHaveCount(10);
  const recoveryCodes = await dialog.getByRole("listitem").allInnerTexts();
  saveAccount({ ...loadAccount(), recoveryCodes });
  for (let i = 0; i < 2; i++) await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await expect(dialog.getByRole("listitem")).toHaveText(recoveryCodes);

  const asked = page.waitForEvent("dialog");
  void page.reload().catch(() => {});
  const leave = await asked;
  expect(leave.type()).toBe("beforeunload");
  await leave.dismiss();
  await expect(dialog.getByRole("listitem")).toHaveText(recoveryCodes);

  await dialog.getByLabel("I have saved these").check();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(page).toHaveURL("/settings");
});

test("after signing out, Back shows no book and other tabs leave by themselves", async ({ openBrowser, api, allowed }) => {
  allowed.push(/Failed to load resource.* 401 /);
  const { id } = await api.createBook("Secret Title");
  const { context, page } = await ownSession(openBrowser);
  const second = await context.newPage();
  await openBook(second, id);
  await page.goto("/");
  await expect(page.getByRole("button", { name: /^Secret Title/ })).toBeVisible();
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL("/sign-in");
  await expect(second).toHaveURL("/sign-in");
  for (const tab of [page, second]) {
    for (let i = 0; i < 2; i++) {
      await tab.goBack({ timeout: 5_000 }).catch(() => {});
      await tab.waitForTimeout(700);
      expect(await tab.content()).not.toContain("Secret Title");
    }
  }
});

test("signing out asks once about unsent details and once about a chapter only this browser has", async ({ openBrowser, api, allowed }) => {
  // The tests above come close to the limit of ten sign-ins a minute, which a quiet minute resets.
  test.setTimeout(130_000);
  await new Promise((resolve) => setTimeout(resolve, 61_000));
  allowed.push(UNREACHABLE, /Failed to load resource.* 40[14] /);
  const { id } = await api.createBook("Only here");
  const { context, page } = await ownSession(openBrowser);
  await openBook(page, id);
  // The server says it has no such chapter, as after its book was removed for good.
  await context.route("**/api/documents/*/sync", (route) =>
    route.fulfill({ status: 404, json: { error: { code: "not_found", message: "Not found." } } }));
  await manuscript(page).focus();
  await page.keyboard.type("Only in this browser.", { delay: 20 });
  await page.waitForTimeout(1_500);
  await closeTab(page);
  const details = await context.newPage();
  await context.route(`**/api/projects/${id}`, (route) => route.abort());
  await details.goto(`/projects/${id}/details`);
  await details.getByLabel("Subtitle").fill("Unsent subtitle");
  await details.waitForTimeout(500);
  await closeTab(details);

  const settings = await context.newPage();
  await settings.goto("/settings");
  await settings.getByRole("button", { name: "Sign out", exact: true }).click();
  for (const download of ["Download the details", "Download the text"]) {
    const [file] = await Promise.all([settings.waitForEvent("download"), settings.getByRole("button", { name: download }).click()]);
    expect(file.suggestedFilename()).toMatch(/\.txt$/);
    await settings.getByRole("button", { name: "Sign out and delete these copies" }).last().click();
  }
  await expect(settings).toHaveURL("/sign-in");
});
