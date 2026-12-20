import { writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { RESULTS_DIR } from "./env";
import { expect, SIGNED_OUT, test } from "./fixtures";
import { prose } from "./prose";
import { manuscript, openBook, openTool, UNREACHABLE } from "./workspace";

const CHAPTERS = 100;
const LONG = 20_000;
const KEYS = 100;

const share = (sorted: number[], part: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] * 10) / 10;

/** From the key press to the end of the frame that painted its letter. */
async function typingTimes(page: Page) {
  await page.evaluate(() => {
    const times: number[] = [];
    (window as unknown as { times: number[] }).times = times;
    addEventListener("keydown", ({ timeStamp }) => {
      requestAnimationFrame(() => {
        const painted = new MessageChannel();
        painted.port1.onmessage = () => times.push(performance.now() - timeStamp);
        painted.port2.postMessage(null);
      });
    }, true);
  });
  const before = (await manuscript(page).innerText()).length;
  await page.keyboard.type("the rain came in off the water ".repeat(4).slice(0, KEYS), { delay: 70 });
  const times = await page.evaluate(() => (window as unknown as { times: number[] }).times);
  expect(times).toHaveLength(KEYS);
  expect((await manuscript(page).innerText()).length - before).toBe(KEYS);
  const sorted = times.sort((a, b) => a - b);
  return { median: share(sorted, 0.5), p95: share(sorted, 0.95), worst: share(sorted, 1) };
}

/** From the first letter of a new word to the moment the number of words in the bar has gone up by one. */
async function countTimes(page: Page) {
  const bar = page.getByRole("banner").locator("p", { hasText: / in the book$/ });
  const start = Number((await bar.innerText()).match(/^[\d,]+/)![0].replaceAll(",", ""));
  await bar.evaluate((element) => {
    const log = { keys: [] as number[], counts: [] as [number, number][] };
    (window as unknown as { log: typeof log }).log = log;
    addEventListener("keydown", (event) => { if (event.key === "w") log.keys.push(event.timeStamp); }, true);
    new MutationObserver(() => log.counts.push([performance.now(), Number(element.textContent!.match(/^[\d,]+/)![0].replaceAll(",", ""))]))
      .observe(element, { characterData: true, childList: true, subtree: true });
  });
  // The caret is inside a word, so the first space ends that one.
  await page.keyboard.press("Meta+ArrowDown");
  await page.waitForTimeout(500);
  await page.keyboard.type(" w".repeat(40), { delay: 70 });
  await page.waitForTimeout(500);
  const { keys, counts } = await page.evaluate(() => (window as unknown as { log: { keys: number[]; counts: [number, number][] } }).log);
  const shown = keys.map((_, i) => counts.find(([, value]) => value === start + i + 1)?.[0]);
  expect(shown).not.toContain(undefined);
  const sorted = keys.map((key, i) => shown[i]! - key).sort((a, b) => a - b);
  return { median: share(sorted, 0.5), p95: share(sorted, 0.95), worst: share(sorted, 1) };
}

test("typing in a 20,000 word chapter of a 100 chapter book", async ({ page, api, openBrowser }) => {
  test.setTimeout(300_000);
  const { id } = await api.createBook("A Long Book");
  const [long] = await api.tree(id);
  await api.write(long.id, prose(LONG));
  for (let i = 2; i <= CHAPTERS; i++) {
    const chapter = await api.addNode(id, { title: `Chapter the ${i}th` });
    await api.write(chapter.id, prose(1_000, i));
  }

  const watchForText = () => {
    const look = () => {
      if (document.querySelectorAll(".manuscript p").length > 100) (window as unknown as { shown: number }).shown = performance.now();
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  };
  const loadTime = async (target: Page) => {
    const shown = await target.waitForFunction(() => (window as unknown as { shown?: number }).shown, undefined, { timeout: 60_000 });
    return Math.round((await shown.jsonValue())!);
  };
  const address = `/projects/${id}?node=${long.id}`;
  await page.addInitScript(watchForText);
  await page.goto(address);
  const firstVisit = await loadTime(page);
  await page.reload();
  const secondVisit = await loadTime(page);

  const other = await (await openBrowser()).newPage();
  await other.addInitScript(watchForText);
  await other.goto("/");
  await other.goto(address);
  const onNewBrowser = await loadTime(other);
  await other.close();

  await manuscript(page).locator("p").nth(250).click();
  await page.waitForTimeout(1_000);
  const typing = await typingTimes(page);
  await page.waitForTimeout(3_000);
  await openTool(page, "Checks");
  await expect(page.getByRole("status").filter({ hasText: /Loading|Checking/ })).toHaveCount(0, { timeout: 120_000 });
  await manuscript(page).locator("p").nth(250).click();
  await page.waitForTimeout(1_000);
  const typingWithChecks = await typingTimes(page);

  await openTool(page, "Goals");
  await manuscript(page).locator("p").nth(250).click();
  await page.waitForTimeout(1_000);
  const typingWithGoals = await typingTimes(page);
  const count = await countTimes(page);

  const numbers = { firstVisit, secondVisit, onNewBrowser, typing, typingWithChecks, typingWithGoals, count };
  writeFileSync(`${RESULTS_DIR}/speed.json`, JSON.stringify(numbers, null, 2));
  test.info().annotations.push({ type: "speed", description: JSON.stringify(numbers) });
  for (const { p95 } of [typing, typingWithChecks, typingWithGoals, count]) expect(p95).toBeLessThan(50);
});

test("JavaScript sent for the sign-in page, the shelf and the workspace", async ({ api, openBrowser }) => {
  const { id } = await api.createBook("Weight");
  const numbers: Record<string, { files: number; compressedKB: number; KB: number }> = {};
  for (const [name, path] of [["sign-in", "/sign-in"], ["shelf", "/"], ["workspace", `/projects/${id}`]]) {
    // A new browser each time, so that nothing comes from the cache.
    const page = await (await openBrowser(name === "sign-in" ? { storageState: SIGNED_OUT } : {})).newPage();
    const scripts: Promise<[number, number]>[] = [];
    page.on("requestfinished", (request) => {
      if (!/\.js(\?|$)/.test(request.url())) return;
      scripts.push(Promise.all([
        request.sizes().then((sizes) => sizes.responseBodySize),
        request.response().then(async (response) => (await response!.body()).length),
      ]));
    });
    await page.goto(path, { waitUntil: "networkidle" });
    const sizes = await Promise.all(scripts);
    const total = (which: 0 | 1) => Math.round(sizes.reduce((sum, size) => sum + size[which], 0) / 1024);
    numbers[name] = { files: sizes.length, compressedKB: total(0), KB: total(1) };
    expect(sizes.length).toBeGreaterThan(0);
  }
  writeFileSync(`${RESULTS_DIR}/bundle.json`, JSON.stringify(numbers, null, 2));
});

test("how much a crash straight after typing or pasting takes", async ({ context, api, allowed }) => {
  test.setTimeout(240_000);
  allowed.push(UNREACHABLE);
  const paste = prose(1_000).join("\n");
  const lost: Record<string, string> = {};
  for (const [name, text, waits] of [["typed at 60 ms a key", prose(8)[0].slice(0, 60), [0, 50]], ["1,000 words pasted", paste, [0, 20, 50, 100, 250]]] as const) {
    for (const wait of waits) {
      const rounds: number[] = [];
      for (let i = 0; i < 5; i++) {
        const { id } = await api.createBook("Crash");
        const page = await context.newPage();
        await openBook(page, id);
        await page.route("**/api/documents/*/sync", (route) => route.abort());
        const cdp = await context.newCDPSession(page);
        await expect(manuscript(page)).toBeFocused();
        if (name.startsWith("typed")) await page.keyboard.type(text, { delay: 60 });
        else {
          await manuscript(page).evaluate((element, pasted) => {
            const clipboardData = new DataTransfer();
            clipboardData.setData("text/plain", pasted);
            element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
          }, text);
        }
        if (wait) await page.waitForTimeout(wait);
        const crashed = page.waitForEvent("crash");
        cdp.send("Page.crash").catch(() => {});
        await crashed;
        await page.close();
        const again = await context.newPage();
        await openBook(again, id);
        await again.waitForTimeout(800);
        const letters = (value: string) => value.replace(/\s+/g, "").length;
        rounds.push(letters(text) - letters((await manuscript(again).locator(":scope > *").allInnerTexts()).join("")));
        await again.close();
      }
      lost[`${name}, crash after ${wait} ms`] = `${rounds.join(", ")} of ${text.replace(/\s+/g, "").length} letters lost`;
    }
  }
  // Measured and reported only: what a crash may take at most is not a promise the app makes.
  writeFileSync(`${RESULTS_DIR}/crash.json`, JSON.stringify(lost, null, 2));
});
