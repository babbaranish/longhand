import type { Page } from "@playwright/test";
import { expect, test, type Api } from "./fixtures";
import { prose } from "./prose";
import { manuscript, openBook } from "./workspace";

/** A browser with one voice on this device and one online voice. Writes down what it is asked to say. */
function fakeSpeech() {
  const local = { voiceURI: "local", name: "Local Voice", lang: "en-GB", localService: true, default: true };
  const online = { voiceURI: "online", name: "Online Voice", lang: "en-GB", localService: false, default: false };
  const spoken: { text: string; voice: string | null; localService: boolean | null }[] = [];
  const calls: string[] = [];
  const synth = {
    speaking: false,
    paused: false,
    pending: false,
    onvoiceschanged: null,
    getVoices: () => [local, online],
    addEventListener() {},
    removeEventListener() {},
    speak(utterance: { text: string; voice: { voiceURI: string; localService: boolean } | null }) {
      spoken.push({ text: utterance.text, voice: utterance.voice?.voiceURI ?? null, localService: utterance.voice?.localService ?? null });
      this.speaking = true;
    },
    cancel() { calls.push("cancel"); this.speaking = false; },
    pause() { calls.push("pause"); this.paused = true; },
    resume() { calls.push("resume"); this.paused = false; },
  };
  // The real one takes only the browser's own voices.
  class Utterance extends EventTarget {
    voice = null;
    constructor(public text: string) { super(); }
  }
  Object.defineProperty(window, "SpeechSynthesisUtterance", { value: Utterance, configurable: true });
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
  Object.assign(window, { spoken, calls, synth });
}

type Fake = { spoken: { text: string; voice: string | null; localService: boolean | null }[]; calls: string[]; synth: { speaking: boolean } };
const heard = (page: Page) => page.evaluate(() => {
  const fake = window as unknown as Fake;
  return { spoken: fake.spoken.map((one) => ({ ...one })), calls: [...fake.calls], speaking: fake.synth.speaking };
});

async function book(api: Api, title: string) {
  const { id } = await api.createBook(title);
  const [chapter] = await api.tree(id);
  await api.write(chapter.id, prose(120, 3));
  return { id, chapter: chapter.id };
}

const bar = (page: Page) => page.getByRole("region", { name: "Read aloud", exact: true });

test("read aloud uses only the local voice, highlights the sentence, and pauses, moves on and closes without changing the text", async ({ page, api }) => {
  const { id, chapter } = await book(api, "Read aloud");
  const before = await api.text(chapter);
  await page.addInitScript(fakeSpeech);
  await openBook(page, id);

  await page.getByRole("button", { name: "Read aloud", exact: true }).click();
  await expect(bar(page)).toBeVisible();
  await expect(bar(page).getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await expect(manuscript(page).locator(".reading-aloud")).not.toHaveCount(0);

  const first = await heard(page);
  expect(first.spoken.length).toBeGreaterThan(0);
  expect(first.spoken.every((one) => one.voice === "local" && one.localService === true)).toBe(true);

  await bar(page).getByRole("button", { name: "Pause", exact: true }).click();
  await expect(bar(page).getByRole("button", { name: "Play", exact: true })).toBeVisible();

  await bar(page).getByRole("button", { name: "Play", exact: true }).click();
  await expect(bar(page).getByRole("button", { name: "Pause", exact: true })).toBeVisible();

  await bar(page).getByRole("button", { name: "Next sentence", exact: true }).click();
  await expect(manuscript(page).locator(".reading-aloud")).not.toHaveCount(0);
  const moved = await heard(page);
  expect(moved.spoken.at(-1)!.text).not.toBe(first.spoken.at(-1)!.text);
  expect(moved.spoken.every((one) => one.voice === "local")).toBe(true);

  await bar(page).getByRole("button", { name: "Close read aloud", exact: true }).click();
  await expect(bar(page)).toHaveCount(0);
  await expect(manuscript(page).locator(".reading-aloud")).toHaveCount(0);
  expect((await heard(page)).speaking).toBe(false);

  // Reading changes nothing that is saved.
  expect(await api.text(chapter)).toBe(before);
});

test("Escape closes read aloud and stops the reading", async ({ page, api }) => {
  const { id } = await book(api, "Read aloud escape");
  await page.addInitScript(fakeSpeech);
  await openBook(page, id);

  await page.getByRole("button", { name: "Read aloud", exact: true }).click();
  await expect(bar(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bar(page)).toHaveCount(0);
  await expect(manuscript(page).locator(".reading-aloud")).toHaveCount(0);
});
