import {
  addAuthenticator, createAccount, expect, hasAccount, loadAccount, SIGNED_OUT, signedInState, signIn, takeRecoveryCode, test,
} from "./fixtures";
import { resetDatabase } from "./reset";
import { ORIGIN, SCREENS_DIR, SETUP_CODE, PORT } from "./env";

const REFUSED = /Failed to load resource.* 401 /;

test.use({ storageState: SIGNED_OUT });

// Needs an empty database, so it only runs against a new container or with E2E_RESET=1.
test("setting up makes one passkey, shows the codes once and lands on an empty shelf", async ({ page, context, allowed }) => {
  if (process.env.E2E_RESET === "1") await resetDatabase();
  test.skip(await hasAccount(context.request), "There is already an account. Run with E2E_RESET=1 to test setup.");
  allowed.push(REFUSED);

  await page.goto("/");
  await expect(page).toHaveURL("/setup");
  for (const scheme of ["light", "dark"] as const) {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: `${SCREENS_DIR}/setup-${scheme}-${width}.png` });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByLabel("Your name").fill("Test Writer");
  await page.getByLabel("Setup code").fill("not-the-right-setup-code");
  await page.getByRole("button", { name: "Use a passkey instead" }).click();
  await page.getByRole("button", { name: "Create my passkey" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "That setup code is not right. Paste only the part after SETUP_CODE=, without spaces." })).toBeVisible();

  await expect(page.getByLabel("Setup code")).not.toHaveAttribute("type", "password");
  // Said under the field, which has the focus.
  await expect(page.getByLabel("Setup code")).toBeFocused();
  await expect(page.getByLabel("Setup code")).toHaveAccessibleDescription(/^That setup code is not right\./);

  // The whole line from the settings file works too.
  const codes = await createAccount(page, `SETUP_CODE=${SETUP_CODE}`);
  expect(codes).toHaveLength(10);
  expect(new Set(codes).size).toBe(10);
  for (const code of codes) expect(code).toMatch(/^[0-9a-hjkmnp-tv-z]{4}(-[0-9a-hjkmnp-tv-z]{4}){3}$/);
  await page.screenshot({ path: `${SCREENS_DIR}/setup-codes-dark-1440.png` });

  const done = page.getByRole("button", { name: "Continue" });
  await expect(done).toBeDisabled();
  await page.getByLabel("I have saved these").check();
  await done.click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("button", { name: /Start your first book/ })).toBeVisible();

  await page.goto("/setup");
  await expect(page).toHaveURL("/");
  await expect(page.getByText(codes[0])).toHaveCount(0);
});

test("pages send a signed-out visitor to sign in", async ({ page }) => {
  const id = "00000000-0000-4000-8000-000000000000";
  for (const path of ["/", "/settings", `/projects/${id}`, `/projects/${id}/details`, "/?view=deleted"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL("/sign-in");
  }
  await page.goto("/setup");
  await expect(page).toHaveURL("/sign-in");
});

test("other names for this machine are refused", async ({ page, request, allowed }) => {
  allowed.push(/ 421 /, new RegExp(`another host: http://(localhost|127\\.0\\.0\\.1):${PORT}$`));
  for (const address of [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`]) {
    for (const path of ["/", "/sign-in", "/api/projects"]) {
      expect((await request.get(`${address}${path}`)).status(), `${address}${path}`).toBe(421);
    }
    expect((await page.goto(`${address}/`))?.status(), address).toBe(421);
    await expect(page.getByText("Open Longhand at its own address.")).toBeVisible();
  }
});

test("signed-out API calls give 401", async ({ request }) => {
  const id = "00000000-0000-4000-8000-000000000000";
  const reads = [
    "/api/projects", `/api/projects/${id}/nodes`, `/api/documents/${id}`, `/api/documents/${id}/versions`, `/api/versions/${id}`,
    `/api/entries?projectId=${id}&kind=note`, "/api/stats?today=2026-12-20", "/api/preferences", `/api/assets/${id}`,
    `/api/projects/${id}/export?format=txt`,
  ];
  for (const path of reads) expect((await request.get(path)).status(), path).toBe(401);
  const writes = [
    ["POST", "/api/projects"], ["PATCH", `/api/projects/${id}`], ["POST", `/api/projects/${id}/nodes`], ["PATCH", `/api/nodes/${id}`],
    ["POST", `/api/nodes/${id}/move`], ["POST", `/api/nodes/${id}/duplicate`], ["POST", `/api/documents/${id}/sync`],
    ["POST", `/api/documents/${id}/versions`], ["POST", `/api/versions/${id}/restore`], ["POST", `/api/projects/${id}/search`],
    ["POST", `/api/projects/${id}/replace`], ["POST", "/api/entries"], ["PATCH", `/api/entries/${id}`],
    ["PATCH", "/api/preferences"], ["POST", "/api/assets"],
  ];
  for (const [method, path] of writes) {
    const answer = await request.fetch(path, { method, data: {}, headers: { origin: ORIGIN } });
    expect(answer.status(), `${method} ${path}`).toBe(401);
  }
});

test("a write from another site is refused, signed in or not", async ({ signedIn, playwright }) => {
  const request = await playwright.request.newContext({ baseURL: ORIGIN, storageState: signedIn });
  for (const headers of [{ origin: "https://example.com" }, undefined]) {
    const answer = await request.post("/api/projects", { data: { title: "Not mine" }, headers });
    expect(answer.status()).toBe(403);
  }
  await request.dispose();
});

test("signing out and in again with the passkey", async ({ page, signedIn }) => {
  expect(signedIn).toBeTruthy();
  await signIn(page);
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL("/sign-in");
  await page.goto("/");
  await expect(page).toHaveURL("/sign-in");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "Longhand" })).toBeVisible();
});

test("a passkey Longhand does not know is refused", async ({ page, allowed, signedIn }) => {
  expect(signedIn).toBeTruthy();
  allowed.push(REFUSED);
  const { passkey } = loadAccount();
  await addAuthenticator(page, { ...passkey, credentialId: Buffer.from("not the right passkey").toString("base64") });
  await page.goto("/sign-in");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "does not know that passkey" })).toBeVisible();
});

test("a recovery code signs in once, ends every other session and never works again", async ({ page, browser, openBrowser, allowed }) => {
  allowed.push(REFUSED);
  const before = await (await openBrowser()).newPage();
  await before.goto("/");
  await expect(before.getByRole("heading", { name: "Longhand" })).toBeVisible();

  const code = takeRecoveryCode();
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Use a recovery code instead" }).click();
  await page.getByLabel("Recovery code").fill(code.toUpperCase().replaceAll("-", " "));
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/settings#security");
  await expect(page.getByRole("heading", { name: "Security" })).toBeFocused();
  // The session the other tests share ended too, so they need a new one whatever happens next.
  await signedInState(browser);
  await before.reload();
  await expect(before).toHaveURL("/sign-in");

  const other = await (await openBrowser({ storageState: SIGNED_OUT })).newPage();
  await other.goto("/recover");
  await other.getByLabel("Recovery code").fill(code);
  await other.getByRole("button", { name: "Sign in" }).click();
  await expect(other.getByText("That code did not work.")).toBeVisible();
  await other.goto("/");
  await expect(other).toHaveURL("/sign-in");
});
