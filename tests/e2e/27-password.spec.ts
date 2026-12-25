import type { Page } from "@playwright/test";
import { SCREENS_DIR, SETUP_CODE } from "./env";
import { expect, SIGNED_OUT, signedInState, signIn, test } from "./fixtures";
import { ageSessions, removePassword, resetDatabase } from "./reset";

const PASSWORD = "three quiet lamps";
const REFUSED = /Failed to load resource.* (400|401|403) /;

test.use({ storageState: SIGNED_OUT });

async function enter(page: Page, password: string) {
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

async function signOut(page: Page) {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL("/sign-in");
}

test("a passkey account can set a password, and then either one signs in", async ({ page, browser, allowed }) => {
  allowed.push(REFUSED);
  await signedInState(browser);
  try {
    await signIn(page);
    await page.goto("/settings");
    await page.getByRole("button", { name: "Set a password" }).click();
    const field = page.getByLabel("New password");
    await field.fill("short");
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(field).toHaveAccessibleDescription(/Use at least 10 characters/);
    await field.fill(PASSWORD);
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page.getByText("Password saved.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Change password" })).toBeFocused();
    // The passkey is no longer the only way in.
    await expect(page.getByRole("button", { name: /^Remove the passkey/ })).toBeEnabled();
    await page.screenshot({ path: `${SCREENS_DIR}/settings-password.png`, fullPage: true });

    await signOut(page);
    await page.screenshot({ path: `${SCREENS_DIR}/sign-in-both.png` });
    const password = page.getByLabel("Password", { exact: true });
    await enter(page, "not the password");
    await expect(password).toBeFocused();
    await expect(password).toHaveAccessibleDescription(/That password is not right/);
    await expect(password).toHaveAttribute("type", "password");
    await page.getByLabel("Show password").check();
    await expect(password).toHaveAttribute("type", "text");
    await enter(page, PASSWORD);
    await expect(page).toHaveURL("/");

    await signOut(page);
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expect(page).toHaveURL("/");

    await ageSessions();
    await page.goto("/settings");
    await page.getByRole("button", { name: "Make new recovery codes" }).click();
    const codes = page.getByRole("dialog", { name: "Make new recovery codes" });
    const confirm = page.getByRole("dialog", { name: "Confirm it's you" });
    await codes.getByRole("button", { name: "Make new codes" }).click();
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(codes.getByText("Nothing was changed, because you did not confirm it's you.")).toBeVisible();
    await codes.getByRole("button", { name: "Make new codes" }).click();
    await page.screenshot({ path: `${SCREENS_DIR}/confirm-password.png` });
    await confirm.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await confirm.getByRole("button", { name: "Confirm" }).click();
    await expect(codes.getByRole("listitem")).toHaveCount(10);
  } finally {
    await removePassword();
  }
});

test("a password sent before the scripts are ready stays out of the address", async ({ openBrowser, browser, allowed }) => {
  allowed.push(/./);
  await signedInState(browser);
  const page = await (await openBrowser({ storageState: SIGNED_OUT, javaScriptEnabled: false })).newPage();
  await page.goto("/recover");
  await page.getByLabel("Recovery code").fill("abcd-efgh-ijkl-mnop");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForLoadState();
  expect(page.url()).not.toContain("abcd");
});

// Last, because it replaces the account that the other tests share.
test("setting up with a password needs no passkey", async ({ page, allowed }) => {
  test.skip(process.env.E2E_RESET !== "1", "Run with E2E_RESET=1 to test setup.");
  allowed.push(REFUSED);
  await resetDatabase();
  try {
    await page.goto("/");
    await expect(page).toHaveURL("/setup");
    await page.getByLabel("Your name").fill("Test Writer");
    await page.getByLabel("Setup code").fill(SETUP_CODE);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: `${SCREENS_DIR}/setup-password-${width}.png`, fullPage: true });
    }
    await page.getByRole("button", { name: "Create my account" }).click();
    await expect(page.getByRole("heading", { name: "Save your recovery codes" })).toBeVisible();
    await page.getByLabel("I have saved these").check();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL("/");
    await signOut(page);
    await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toHaveCount(0);
    await enter(page, PASSWORD);
    await expect(page).toHaveURL("/");
  } finally {
    await resetDatabase();
  }
});
