import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test as base, expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";
import * as Y from "yjs";
import { fromBase64, toBase64 } from "@/lib/base64";
import { DEFAULT_PREFERENCES, YJS_FIELD, type DocumentState, type Entry, type Goal, type Project, type TreeNode } from "@/lib/types";
import { plainText } from "@/lib/manuscript/plain-text";
import { localDay } from "@/lib/words";
import { ORIGIN, SETUP_CODE, WORK_DIR } from "./env";

export { expect };

export const SIGNED_OUT = { cookies: [], origins: [] };

/* ---- The account ---- */

interface Credential {
  credentialId: string;
  isResidentCredential: boolean;
  rpId?: string;
  privateKey: string;
  userHandle?: string;
  signCount: number;
}
interface Account {
  passkey: Credential;
  recoveryCodes: string[];
}

const accountFile = join(WORK_DIR, "account.json");
export const stateFile = join(WORK_DIR, "signed-in.json");

export function saveAccount(account: Account) {
  mkdirSync(WORK_DIR, { recursive: true });
  writeFileSync(accountFile, JSON.stringify(account));
}

export function loadAccount(): Account {
  if (!existsSync(accountFile)) {
    throw new Error("The test database has an account this machine has no passkey for. Reset it: E2E_RESET=1 pnpm test:e2e");
  }
  return JSON.parse(readFileSync(accountFile, "utf8")) as Account;
}

/** Each code works once, so a used one is not handed out again. */
export function takeRecoveryCode(): string {
  const account = loadAccount();
  const code = account.recoveryCodes.shift();
  if (!code) throw new Error("All recovery codes are used. Reset the test database: E2E_RESET=1 pnpm test:e2e");
  saveAccount(account);
  return code;
}

/** A passkey device built into the browser that always says yes, or with `verified: false` always no. */
export async function addAuthenticator(page: Page, passkey?: Credential, { verified = true } = {}) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: verified,
      automaticPresenceSimulation: true,
    },
  });
  if (passkey) {
    // The server refuses a counter that does not grow, and the time always does.
    const signCount = 2_000_000_000 + Math.floor((Date.now() - Date.UTC(2026, 11, 1)) / 100);
    await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: { ...passkey, signCount } });
  }
  return {
    passkeys: async () => (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials as Credential[],
    remove: () => cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId }),
  };
}

export async function hasAccount(request: APIRequestContext): Promise<boolean> {
  return (await request.get(`${ORIGIN}/sign-in`)).url().endsWith("/sign-in");
}

/** Fills in the setup form and keeps the new passkey and codes for later runs. Ends on the codes. */
export async function createAccount(page: Page, code = SETUP_CODE): Promise<string[]> {
  const device = await addAuthenticator(page);
  await page.getByLabel("Your name").fill("Test Writer");
  await page.getByLabel("Setup code").fill(code);
  const choose = page.getByRole("button", { name: "Use a passkey instead" });
  if (await choose.isVisible()) await choose.click();
  await page.getByRole("button", { name: "Create my passkey" }).click();
  let recoveryCodes: string[] = [];
  try {
    await expect(page.getByRole("heading", { name: "Save your recovery codes" })).toBeVisible();
    recoveryCodes = await page.getByRole("listitem").allInnerTexts();
  } finally {
    // Kept even when the codes never came, or no later run could sign in to this account.
    const [passkey] = await device.passkeys();
    if (passkey) saveAccount({ passkey, recoveryCodes });
  }
  return recoveryCodes;
}

export async function signIn(page: Page) {
  const device = await addAuthenticator(page, loadAccount().passkey);
  await page.goto("/sign-in");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page).toHaveURL("/");
  return device;
}

/** A session for the tests to share. Signs in again when a test ended the last one. */
export async function signedInState(browser: Browser): Promise<string> {
  if (existsSync(stateFile)) {
    const kept = await browser.newContext({ baseURL: ORIGIN, storageState: stateFile });
    const answer = await kept.request.get("/api/preferences");
    await kept.close();
    if (answer.ok()) return stateFile;
  }
  const context = await browser.newContext({ baseURL: ORIGIN });
  const page = await context.newPage();
  if (await hasAccount(context.request)) await signIn(page);
  else {
    await page.goto("/setup");
    await createAccount(page);
  }
  await context.storageState({ path: stateFile });
  await context.close();
  return stateFile;
}

/* ---- What no test may cause ---- */

async function watch(context: BrowserContext, problems: string[]) {
  const outside = (address: string) => {
    const { protocol, origin } = new URL(address);
    if (!["data:", "blob:", "about:"].includes(protocol) && origin !== ORIGIN && origin !== ORIGIN.replace("http", "ws")) {
      problems.push(`request to another host: ${origin}`);
    }
  };
  context.on("request", (request) => outside(request.url()));
  context.on("page", (page) => page.on("websocket", (socket) => outside(socket.url())));
  context.on("console", (message) => {
    if (message.type() === "error") problems.push(`console error: ${message.text()} (${message.location().url})`);
  });
  context.on("weberror", (error) => problems.push(`page error: ${error.error().stack ?? error.error().message}`));
  await context.exposeBinding("reportViolation", (_source, what: string) => void problems.push(`security policy: ${what}`));
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const { violatedDirective, blockedURI, sourceFile } = event;
      (window as unknown as { reportViolation(what: string): void }).reportViolation(
        `${violatedDirective} blocked ${blockedURI} (${sourceFile})`,
      );
    });
  });
}

/* ---- Books, through the app's own API ---- */

const SEED = "seed";

export class Api {
  constructor(private readonly request: APIRequestContext) {}

  async call<T>(method: string, path: string, data?: unknown): Promise<T> {
    const response = await this.request.fetch(path, { method, data: data as object, headers: { origin: ORIGIN } });
    if (!response.ok()) throw new Error(`${method} ${path} gave ${response.status()}: ${await response.text()}`);
    return (await response.json()) as T;
  }

  createBook = (title: string, more: object = {}) => this.call<Project>("POST", "/api/projects", { title, ...more });
  tree = (projectId: string) => this.call<TreeNode[]>("GET", `/api/projects/${projectId}/nodes`);
  addNode = (projectId: string, node: Partial<TreeNode> = {}) =>
    this.call<TreeNode>("POST", `/api/projects/${projectId}/nodes`, {
      projectId, parentId: null, section: "body", kind: "chapter", title: "", ...node,
    });

  /** Adds paragraphs to the end of a chapter, as another device would. */
  async write(nodeId: string, paragraphs: string[], day = localDay()) {
    const doc = await this.document(nodeId);
    const before = Y.encodeStateVector(doc);
    doc.transact(() => {
      const text = doc.getXmlFragment(YJS_FIELD);
      // Someone who writes in a new chapter writes in its blank paragraph, not after it.
      if (!plainText(doc)) text.delete(0, text.length);
      text.push(paragraphs.map((text) => {
        const paragraph = new Y.XmlElement("paragraph");
        paragraph.insert(0, [new Y.XmlText(text)]);
        return paragraph;
      }));
    }, SEED);
    await this.call("POST", `/api/documents/${nodeId}/sync`, {
      update: toBase64(Y.encodeStateAsUpdate(doc, before)),
      stateVector: toBase64(Y.encodeStateVector(doc)),
      day,
    });
  }

  async document(nodeId: string): Promise<Y.Doc> {
    const { state } = await this.call<DocumentState>("GET", `/api/documents/${nodeId}`);
    const doc = new Y.Doc();
    if (state) Y.applyUpdate(doc, fromBase64(state));
    return doc;
  }

  /** What the server holds, one line per block. */
  async text(nodeId: string): Promise<string> {
    const read = (node: unknown): string =>
      node instanceof Y.XmlText
        ? (node.toDelta() as { insert: unknown }[]).map(({ insert }) => (typeof insert === "string" ? insert : "\n")).join("")
        : node instanceof Y.XmlElement && node.nodeName === "sceneBreak"
          ? "* * *"
          : (node as Y.XmlElement).toArray().map(read).join("\n");
    return (await this.document(nodeId)).getXmlFragment(YJS_FIELD).toArray().map(read).join("\n");
  }

  /** Takes away every book, the notes without a book and the goals, and puts the settings back. */
  async startFresh() {
    for (const view of ["active", "archived"]) {
      for (const { id } of await this.call<Project[]>("GET", `/api/projects?view=${view}`)) {
        await this.call("PATCH", `/api/projects/${id}`, { deleted: true });
      }
    }
    for (const { id } of await this.call<Entry[]>("GET", "/api/entries")) await this.call("PATCH", `/api/entries/${id}`, { deleted: true });
    for (const { id } of await this.call<Goal[]>("GET", "/api/goals")) await this.call("PATCH", `/api/goals/${id}`, { deleted: true });
    await this.call("PATCH", "/api/preferences", DEFAULT_PREFERENCES);
  }
}

/* ---- Fixtures ---- */

interface Fixtures {
  api: Api;
  /** Errors a test causes on purpose, such as going offline. Everything else fails it. */
  allowed: RegExp[];
  problems: string[];
  /** Another browser on the same account, watched like the first. */
  openBrowser(options?: Parameters<Browser["newContext"]>[0]): Promise<BrowserContext>;
}

export const test = base.extend<Fixtures, { signedIn: string }>({
  signedIn: [async ({ browser }, provide) => provide(await signedInState(browser)), { scope: "worker", timeout: 60_000 }],
  storageState: ({ signedIn }, provide) => provide(signedIn),

  allowed: async ({}, provide) => provide([]),
  problems: [
    async ({ allowed }, provide) => {
      const problems: string[] = [];
      await provide(problems);
      // Chrome sometimes asks for this by itself. The app names its icon in the page.
      const ignored = [/404 .*\/favicon\.ico/, ...allowed];
      expect(problems.filter((problem) => !ignored.some((pattern) => pattern.test(problem)))).toEqual([]);
    },
    { auto: true },
  ],
  context: async ({ context, problems }, provide) => {
    await watch(context, problems);
    await provide(context);
  },
  openBrowser: async ({ browser, problems, signedIn }, provide) => {
    const opened: BrowserContext[] = [];
    await provide(async (options) => {
      const context = await browser.newContext({ baseURL: ORIGIN, storageState: signedIn, ...options });
      await watch(context, problems);
      opened.push(context);
      return context;
    });
    await Promise.all(opened.map((context) => context.close()));
  },

  /** Every test that asks for this starts with an empty shelf and default settings. */
  api: async ({ playwright, signedIn }, provide) => {
    const request = await playwright.request.newContext({ baseURL: ORIGIN, storageState: signedIn });
    const api = new Api(request);
    await api.startFresh();
    await provide(api);
    await request.dispose();
  },
});
