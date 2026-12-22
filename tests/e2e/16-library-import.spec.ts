import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import sharp from "sharp";
import * as Y from "yjs";
import { toBase64 } from "@/lib/base64";
import { putComment, readComments } from "@/lib/comments/comments";
import { type Asset, type Draft, type Entry, type Goal, type Project, type TreeNode, type VersionInfo, YJS_FIELD } from "@/lib/types";
import { localDay } from "@/lib/words";
import { FakeGoogle, FOLDER, SCRIPT_URL } from "../drive/google";
import { p, styled, t, wordFile } from "../import/word-file";
import { SCREENS_DIR } from "./env";
import { download } from "./files";
import { type Api, expect, test } from "./fixtures";
import { closeTool, manuscript, openTool, UNREACHABLE } from "./workspace";

const PHONE = { width: 375, height: 812 };
const link = (page: Page, title: string) => page.getByRole("link", { name: title, exact: true });
const importer = (page: Page) => page.getByRole("dialog", { name: "Import or restore" });
/** The message of the dialog itself: the app's passing messages have an empty alert of their own in there. */
const problem = (dialog: Locator) => dialog.getByRole("alert").filter({ hasText: /\S/ });
const shoot = (page: Page, name: string) => page.screenshot({ path: `${SCREENS_DIR}/${name}.png`, animations: "disabled" });
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex").slice(0, 12);

/** For answers that are files. */
async function bytesOf(api: Api, path: string): Promise<Buffer> {
  const { request } = api as unknown as { request: APIRequestContext };
  const response = await request.get(path);
  expect(response.ok(), path).toBe(true);
  return response.body();
}

async function openImport(page: Page) {
  if (new URL(page.url(), "http://x").pathname !== "/") await page.goto("/");
  await page.getByRole("button", { name: "Import or restore" }).click();
  await expect(importer(page).getByRole("button", { name: "Choose a file" })).toBeFocused();
}

// From a file on disk, because a library can be larger than Playwright takes from memory.
async function give(page: Page, name: string, buffer: Buffer | Uint8Array) {
  const path = test.info().outputPath(name);
  writeFileSync(path, buffer);
  await importer(page).locator("input[type=file]").setInputFiles(path);
}

async function saveFile(page: Page, act: () => Promise<void>) {
  const waiting = page.waitForEvent("download", { timeout: 60_000 });
  await act();
  const file = await waiting;
  return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
}

/* ---- A book with one of everything ---- */

const plain = (background: string) => sharp({ create: { width: 60, height: 90, channels: 3, background } }).png().toBuffer();
/** Noise does not pack, so this makes a file of several MB that goes in several parts. */
const noise = () => sharp(randomBytes(2400 * 2400 * 3), { raw: { width: 2400, height: 2400, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
const addImage = (api: Api, projectId: string, bytes: Buffer) => api.call<Asset>("POST", `/api/assets?projectId=${projectId}`, bytes);

async function edit(api: Api, draftId: string, change: (doc: Y.Doc, text: Y.XmlFragment) => void) {
  const doc = await api.document(draftId);
  const before = Y.encodeStateVector(doc);
  doc.transact(() => change(doc, doc.getXmlFragment(YJS_FIELD)));
  await api.call("POST", `/api/documents/${draftId}/sync`, {
    update: toBase64(Y.encodeStateAsUpdate(doc, before)), stateVector: toBase64(Y.encodeStateVector(doc)), day: localDay(),
  });
}

async function richBook(api: Api, title: string, picture: () => Promise<Buffer> = () => plain("#822")) {
  const { id } = await api.createBook(title, {
    subtitle: "A Story of the Coast", description: "Two sisters.", synopsis: "They walk north.\n\nOnly one returns.", genre: "Historical",
    status: "drafting", cloth: "plum", type: "novella", targetWords: 40_000, frontMatter: { author: "Ines Duarte", dedication: "For M." },
  });
  const [cover, portrait, inText] = [await addImage(api, id, await picture()), await addImage(api, id, await plain("#228")), await addImage(api, id, await picture())];
  await api.call("PATCH", `/api/projects/${id}`, { coverAssetId: cover.id });

  const [loose] = await api.tree(id);
  await api.call("PATCH", `/api/nodes/${loose.id}`, { title: "Before" });
  const act = await api.addNode(id, { kind: "act", title: "The Departure" });
  const one = await api.addNode(id, { parentId: act.id, title: "Low Water" });
  const scene = await api.addNode(id, { parentId: one.id, kind: "scene", title: "The inn" });
  const plot = await api.addNode(id, { parentId: act.id, kind: "plot", title: "The letter" });
  const two = await api.addNode(id, { parentId: act.id, title: "Cut Chapter" });
  const front = await api.addNode(id, { section: "front", kind: "page", title: "Map" });
  await api.call("PATCH", `/api/nodes/${one.id}`, { description: "They meet at the quay.", notes: "Make it rain.", status: "revising" });
  await api.call("PATCH", `/api/nodes/${act.id}`, { description: "Everything before the sea." });
  await api.call("PATCH", `/api/nodes/${plot.id}`, { description: "It is found under the floor." });

  const comment = { id: randomUUID(), text: "Was it really cold?", quote: "bitterly cold", createdAt: "2026-12-01T08:00:00.000Z", resolvedAt: null };
  await edit(api, one.id, (doc, text) => {
    const heading = new Y.XmlElement("heading");
    heading.setAttribute("level", 2 as never);
    heading.insert(0, [new Y.XmlText("Night")]);
    const words = new Y.XmlText();
    const paragraph = new Y.XmlElement("paragraph");
    paragraph.insert(0, [words]);
    const image = new Y.XmlElement("image");
    image.setAttribute("assetId", inText.id);
    image.setAttribute("alt", "The harbour");
    text.push([heading, paragraph, new Y.XmlElement("sceneBreak"), image]);
    words.insert(0, "It was ", {});
    words.insert(7, "bitterly cold", { bold: {}, comment: { id: comment.id } });
    words.insert(20, " that night.", { bold: null, comment: null });
    putComment(doc, comment);
  });
  await api.call("POST", `/api/documents/${one.id}/versions`, { name: "Before the cut" });
  await api.write(one.id, ["She left at dawn."]);
  const second = await api.call<Draft>("POST", `/api/nodes/${one.id}/drafts`, { name: "Told by the sister" });
  await api.write(second.id, ["I never saw the sea again after that."]);
  await api.call("POST", `/api/documents/${second.id}/versions`, { name: "First try" });
  await api.write(loose.id, ["It began with rain."]);
  await api.write(scene.id, ["The inn was full."]);
  await api.write(front.id, ["North is up."]);
  await api.write(two.id, ["Nobody will miss this."]);
  await api.call("PATCH", `/api/nodes/${two.id}`, { deleted: true });

  await api.call("POST", "/api/entries", {
    kind: "character", projectId: id, title: "Ines", pinned: true, tags: ["lead"], nodeIds: [one.id],
    data: { age: "31", role: "Lighthouse keeper", appearance: "Tall.", motivation: "To leave.", portraitAssetId: portrait.id },
  });
  await api.call("POST", "/api/entries", { kind: "note", projectId: id, title: "Tide tables", body: "High water at six.\n\nLow at noon.", tags: ["sea"], data: { category: "Research" } });
  await api.call("POST", "/api/goals", { kind: "chapter", projectId: id, nodeId: one.id, targetWords: 3_000, dueOn: "2027-03-01" });
  await api.call("POST", "/api/goals", { kind: "weekly", projectId: id, targetWords: 2_500 });
  await api.call("POST", "/api/goals", { kind: "milestone", projectId: id, title: "Send to Ana", dueOn: "2027-05-01" });
  return { id, chapter: one.id, second: second.id };
}

/** All that a writer put into a book, with names and checksums in place of ids. */
async function contents(api: Api, projectId: string) {
  const project = [...(await api.call<Project[]>("GET", "/api/projects?view=all"))].find((book) => book.id === projectId)!;
  const live = await api.tree(projectId);
  const deleted = await api.call<TreeNode[]>("GET", `/api/projects/${projectId}/nodes?deleted=1`);
  const titleOf = new Map([...live, ...deleted].map((node) => [node.id, node.title]));
  const images = new Map<string, string>();
  const picture = async (id: string | null | undefined) => {
    if (!id) return null;
    if (!images.has(id)) images.set(id, sha(await bytesOf(api, `/api/assets/${id}`)));
    return images.get(id)!;
  };
  const textOf = async (doc: Y.Doc) => {
    const xml = doc.getXmlFragment(YJS_FIELD).toString();
    for (const [, id] of xml.matchAll(/assetId="([^"]+)"/gi)) await picture(id);
    // The editor gives each comment mark a name of its own, which the first text here does not have yet.
    return { xml: xml.replace(/<(\/?)comment--[^ >]+/g, "<$1comment").replace(/assetId="([^"]+)"/gi, (_, id: string) => `image ${images.get(id)}`), comments: [...readComments(doc).values()] };
  };
  const order = (a: unknown, b: unknown) => JSON.stringify(a).localeCompare(JSON.stringify(b));
  const drafts = [];
  for (const node of live.filter((each) => each.documentId)) {
    for (const draft of await api.call<Draft[]>("GET", `/api/nodes/${node.id}/drafts`)) {
      const versions = [];
      for (const version of await api.call<VersionInfo[]>("GET", `/api/documents/${draft.id}/versions`)) {
        const { text } = await api.call<{ text: string }>("GET", `/api/versions/${version.id}`);
        versions.push({ kind: version.kind, name: version.name, words: version.wordCount, at: version.createdAt, text });
      }
      drafts.push({ chapter: node.title, name: draft.name, primary: draft.isPrimary, words: draft.wordCount, versions, ...(await textOf(await api.document(draft.id))) });
    }
  }
  const nodes = (tree: TreeNode[]) =>
    tree.map((n) => ({ ...n, id: 0, projectId: 0, documentId: n.documentId && 0, parentId: n.parentId && titleOf.get(n.parentId), updatedAt: 0 })).sort(order);
  const entries = [];
  for (const entry of (await api.call<Entry[]>("GET", `/api/entries?projectId=${projectId}`)).filter((each) => each.projectId === projectId)) {
    entries.push({
      ...entry, id: 0, projectId: 0, updatedAt: 0, data: { ...entry.data, portraitAssetId: await picture(entry.data.portraitAssetId) },
      nodeIds: entry.nodeIds.map((id) => titleOf.get(id)).sort(),
    });
  }
  const goals = (await api.call<Goal[]>("GET", `/api/goals?projectId=${projectId}`)).filter((goal) => goal.projectId === projectId)
    .map(({ kind, title, targetWords, dueOn, nodeId }) => ({ kind, title, targetWords, dueOn, chapter: nodeId && titleOf.get(nodeId) }));
  return {
    project: { ...project, id: 0, title: project.title.replace(" (imported)", ""), coverAssetId: await picture(project.coverAssetId), updatedAt: 0, createdAt: 0, lastOpenedAt: 0, deletedAt: 0 },
    live: nodes(live), deleted: nodes(deleted), drafts: drafts.sort(order), entries: entries.sort(order), goals: goals.sort(order),
  };
}

/** What the app shows of the book, screen by screen. */
async function screens(page: Page, projectId: string, chapterId: string) {
  const seen: Record<string, string> = {};
  const read = async (selector: string) => (await page.locator(selector).innerText()).replace(/ \(imported\)/g, "").replace(/(Edited|Saved) (just now|\d+ \w+ ago)/g, "$1");
  await page.goto(`/projects/${projectId}?node=${chapterId}`);
  await expect(manuscript(page)).toContainText("bitterly cold");
  seen.text = await manuscript(page).innerText();
  await expect(manuscript(page).locator("img")).toHaveJSProperty("complete", true);
  seen.image = String(await manuscript(page).locator("img").evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight, img.alt]));
  for (const tool of ["Comments", "Versions", "Characters", "Notes", "Goals", "Drafts"]) {
    await openTool(page, tool);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("#tools").getByText("Opening", { exact: true })).toHaveCount(0);
    // The days of writing stay with the original, or they would count twice. The goals themselves are compared in contents().
    seen[tool] = tool === "Goals" ? (await read("#tools")).replace(/[\d,]+ of|[\d,]+ left|^(Today|This (week|month))\t.*/gm, "") : await read("#tools");
    await closeTool(page);
  }
  await openTool(page, "Outline");
  await expect(page.locator("#view")).toContainText("They meet at the quay.");
  seen.outline = await read("#view");
  return seen;
}

/* ---- Longhand files ---- */

test("a Longhand file of one book: keep both, replace and skip", async ({ page, api }) => {
  test.setTimeout(180_000);
  const title = `Salt Road ${Date.now()}`;
  const book = await richBook(api, title);
  const before = await contents(api, book.id);
  await page.goto(`/projects/${book.id}/details`);
  const file = await saveFile(page, () => page.getByRole("link", { name: "Download a Longhand file" }).click());
  expect(file.name).toMatch(new RegExp(`^${title} \\d{4}-\\d\\d-\\d\\d\\.longhand$`));

  await openImport(page);
  await give(page, file.name, file.bytes);
  const dialog = importer(page);
  await expect(dialog.getByText("Already on your shelf")).toBeVisible();
  await expect(dialog.getByText(`${before.project.wordCount} words, 2 chapters`).first()).toBeVisible();
  await expect(dialog.getByText("1 other draft, ")).toBeVisible();
  // Nothing has changed since, so nothing is added unless the writer wants it.
  await expect(dialog.getByText("Same as now")).toBeVisible();
  await expect(dialog.getByLabel("Skip")).toBeChecked();
  await expect(dialog.getByRole("button", { name: "Add to shelf" })).toBeDisabled();
  await dialog.getByLabel("Keep both").check();
  await shoot(page, "import-keep-both-1440");
  await dialog.getByRole("button", { name: "Add to shelf" }).click();
  await expect(dialog.getByText(`“${title} (imported)” is on your shelf`)).toBeVisible();
  await dialog.getByRole("link", { name: "Open the book" }).click();
  await expect(page).toHaveURL(/\/projects\//);
  const copyId = /projects\/([0-9a-f-]{36})/.exec(page.url())![1];
  expect(copyId).not.toBe(book.id);
  expect(await contents(api, copyId)).toEqual(before);
  expect(await contents(api, book.id)).toEqual(before);

  const copyChapter = (await api.tree(copyId)).find((node) => node.title === "Low Water")!.id;
  expect(await screens(page, copyId, copyChapter)).toEqual(await screens(page, book.id, book.chapter));
  await page.goto("/");
  await expect(link(page, title)).toBeVisible();
  await expect(link(page, `${title} (imported)`)).toBeVisible();

  // Replace. Only the book the file came from goes, after a question that names both.
  await api.call("PATCH", `/api/projects/${book.id}`, { synopsis: "Changed since." });
  await openImport(page);
  await give(page, file.name, file.bytes);
  await expect(dialog.getByText("Same as now")).toHaveCount(0);
  await expect(dialog.getByLabel("Replace")).toBeChecked();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByRole("heading", { name: `Replace “${title}”?` })).toBeVisible();
  await expect(dialog.getByText("moves to Deleted")).toBeVisible();
  await shoot(page, "import-replace-1440");
  await dialog.getByRole("button", { name: "Go back" }).click();
  await expect(dialog.getByLabel("Replace")).toBeChecked();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: "Replace and add" }).click();
  await expect(dialog.getByText(`“${title}” is on your shelf`)).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(link(page, title)).toHaveCount(1);
  const shelf = await api.call<Project[]>("GET", "/api/projects?view=active");
  const now = shelf.find((each) => each.title === title)!;
  expect([book.id, copyId]).not.toContain(now.id);
  expect(now.synopsis).toBe(before.project.synopsis);
  expect(await contents(api, now.id)).toEqual(before);
  const [old] = (await api.call<Project[]>("GET", "/api/projects?view=deleted")).filter((each) => each.id === book.id);
  expect(old.synopsis).toBe("Changed since.");

  // Skip adds nothing, and says so.
  await openImport(page);
  await give(page, file.name, file.bytes);
  await expect(dialog.getByLabel("Skip")).toBeChecked();
  await expect(dialog.getByText("Nothing is chosen yet.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Add to shelf" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await api.call<Project[]>("GET", "/api/projects?view=active")).toHaveLength(shelf.length);
});

test("the dialogs ask for a title where it is missing, and fit a finger", async ({ page }) => {
  await page.setViewportSize(PHONE);
  /** What is too small to press, or makes an iPhone zoom in. */
  const small = (dialog: Locator) =>
    dialog.evaluate((box) =>
      [...box.querySelectorAll<HTMLElement>("button, a, input, select, textarea, summary")].flatMap((control) => {
        const target = control.matches("[type=radio], [type=checkbox]") ? (control.closest("label") ?? control) : control;
        const { width, height } = target.getBoundingClientRect();
        if (width <= 1 || height <= 1) return [];
        const zooms = control.matches("input:not([type=radio], [type=checkbox]), select, textarea") && parseFloat(getComputedStyle(control).fontSize) < 16;
        return height < 44 || width < 44 || zooms ? [`${control.tagName} ${control.textContent || control.getAttribute("aria-label")} ${width}x${height}${zooms ? " small text" : ""}`] : [];
      }),
    );
  const needs = "Give the book a title. You can change it later.";

  await page.goto("/");
  await page.getByRole("button", { name: "New book", exact: true }).click();
  const fresh = page.getByRole("dialog", { name: "New book" });
  expect(await small(fresh)).toEqual([]);
  await fresh.getByLabel("Target words").fill("6000000");
  await fresh.getByRole("button", { name: "Start writing" }).click();
  await expect(fresh.getByText(needs)).toBeVisible();
  await expect(fresh.getByText("Use a whole number up to 5,000,000, or leave it empty.")).toBeVisible();
  await expect(fresh.getByLabel("Title")).toBeFocused();
  await shoot(page, "new-book-errors-375");
  await page.keyboard.type("A");
  await expect(fresh.getByText(needs)).toHaveCount(0);
  await expect(fresh.getByLabel("Title")).toHaveAccessibleDescription("Looks right");
  await fresh.getByRole("button", { name: "Start writing" }).click();
  await expect(fresh.getByLabel("Target words")).toBeFocused();
  await fresh.getByRole("button", { name: "Cancel" }).click();

  await openImport(page);
  expect(await small(importer(page))).toEqual([]);
  await give(page, "salt.md", Buffer.from("# One\n\nRain.\n\n# Two\n\nSun.\n"));
  const title = importer(page).getByLabel("Book title");
  await title.fill(" ");
  expect(await small(importer(page))).toEqual([]);
  await importer(page).getByRole("button", { name: "Add to shelf" }).click();
  await expect(importer(page).getByText(needs)).toBeVisible();
  await expect(title).toBeFocused();
  await page.keyboard.type("A");
  await expect(importer(page).getByText(needs)).toHaveCount(0);

  await page.goto("/settings#backup");
  await page.getByRole("button", { name: "Connect Google Drive" }).click();
  const drive = page.getByRole("dialog", { name: "Connect Google Drive" });
  expect(await small(drive)).toEqual([]);
  await drive.getByLabel("Link to the folder").fill("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWx");
  for (const step of ["Step 2 of 3", "Step 3 of 3"]) {
    await drive.getByRole("button", { name: "Next" }).click();
    await expect(drive.getByText(step)).toBeVisible();
    expect(await small(drive), step).toEqual([]);
  }
});

test("a chapter with 60 lists inside each other keeps every word, twice over", async ({ page, api }) => {
  test.setTimeout(120_000);
  const title = `Deep ${Date.now()}`;
  const { id } = await api.createBook(title);
  const [node] = await api.tree(id);
  const words = Array.from({ length: 60 }, (_, i) => `level${i + 1}.`);
  await edit(api, node.id, (_doc, text) => {
    let into: Y.XmlFragment | Y.XmlElement = text;
    for (const word of words) {
      const [list, item, paragraph] = [new Y.XmlElement("bulletList"), new Y.XmlElement("listItem"), new Y.XmlElement("paragraph")];
      into.push([list]);
      list.push([item]);
      item.push([paragraph]);
      paragraph.push([new Y.XmlText(word)]);
      into = item;
    }
  });
  const wordsOf = async (projectId: string) => (await api.text((await api.tree(projectId))[0].documentId!)).match(/level\d+\./g);
  expect(await wordsOf(id)).toEqual(words);

  let from = id;
  for (const round of [1, 2]) {
    const file = await bytesOf(api, `/api/projects/${from}/backup`);
    await openImport(page);
    await give(page, "deep.longhand", file);
    await importer(page).getByLabel("Keep both").check();
    await importer(page).getByRole("button", { name: "Add to shelf" }).click();
    await importer(page).getByRole("link", { name: "Open the book" }).click();
    await expect(manuscript(page)).toContainText("level60.");
    from = /projects\/([0-9a-f-]{36})/.exec(page.url())![1];
    expect(await wordsOf(from), `round ${round}`).toEqual(words);
    expect((await manuscript(page).innerText()).match(/level\d+\./g)).toEqual(words);
  }
  await shoot(page, "import-deep-1440");
  for (const format of ["txt", "docx", "pdf", "epub"]) expect((await bytesOf(api, `/api/projects/${from}/export?format=${format}`)).length, format).toBeGreaterThan(300);
});

test("the whole library, out of Settings and back into an empty shelf", async ({ page, api }) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const [first, other] = [`First ${stamp}`, `Second ${stamp}`];
  const book = await richBook(api, first);
  await api.createBook(other);
  const before = await contents(api, book.id);
  const weekly = { kind: "weekly", projectId: null, targetWords: 4_321 };
  await api.call("POST", "/api/goals", weekly);
  const backUp = async () => {
    await page.goto("/settings#backup");
    const file = await saveFile(page, () => page.getByRole("button", { name: "Download everything" }).click());
    await expect(page.getByText(`Downloaded ${file.name}.`)).toBeVisible();
    return file;
  };
  const restore = async (file: { name: string; bytes: Buffer }, loose: boolean) => {
    await api.startFresh();
    await page.goto("/");
    const cover = (await page.getByRole("button", { name: /^Start (your first|a new) book/ }).boundingBox())!;
    expect(cover.width).toBeGreaterThan(200);
    expect(cover.height).toBeGreaterThan(cover.width);
    if (!loose) await shoot(page, "shelf-empty-1440");
    await page.getByRole("button", { name: "Restore a backup" }).click();
    await give(page, file.name, file.bytes);
    const dialog = importer(page);
    const books = dialog.getByRole("group", { name: "Books in this file" }).getByRole("checkbox");
    await expect(books).toHaveCount(2);
    for (const title of [first, other]) await expect(books.and(dialog.getByRole("checkbox", { name: new RegExp(`^${title}`) }))).toBeChecked();
    // Books deleted in earlier tests are in the file as well, on their own and not chosen.
    for (const box of await dialog.getByRole("group", { name: /^In Deleted when/ }).getByRole("checkbox").all()) await expect(box).not.toBeChecked();
    await expect(dialog.getByText(/belongs? to no book/)).toHaveCount(loose ? 1 : 0);
    if (loose) await shoot(page, "import-library-1440");
    await dialog.getByRole("button", { name: "Add to shelf" }).click();
    await expect(dialog.getByText("2 books are on your shelf")).toBeVisible({ timeout: 60_000 });
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(link(page, first)).toBeVisible();
    await expect(link(page, other)).toBeVisible();
    const back = (await api.call<Project[]>("GET", "/api/projects?view=active")).find((each) => each.title === first)!;
    expect(await contents(api, back.id)).toEqual(before);
    expect((await api.call<Goal[]>("GET", "/api/goals")).filter((goal) => goal.projectId === null)).toMatchObject([weekly]);
  };
  // A goal for every book comes back, also when there is no loose note to bring it along.
  await restore(await backUp(), false);
  await api.call("POST", "/api/entries", { kind: "note", projectId: null, title: "For any book", body: "Keep this." });
  await restore(await backUp(), true);
  expect((await api.call<Entry[]>("GET", "/api/entries")).filter((entry) => entry.projectId === null)).toMatchObject([{ title: "For any book", body: "Keep this." }]);
});

test("an upload goes on by itself after a short break, and by Try again after a long one", async ({ page, context, api, allowed }) => {
  test.setTimeout(120_000);
  allowed.push(UNREACHABLE);
  const title = `Large ${Date.now()}`;
  const book = await richBook(api, title, noise);
  const bytes = Buffer.from(await bytesOf(api, `/api/projects/${book.id}/backup`));
  const parts = Math.ceil(bytes.length / (2 * 1024 * 1024));
  expect(parts).toBeGreaterThan(3);
  const offsets: number[] = [];
  await page.route("**/api/imports/*?offset=*", async (route) => {
    offsets.push(Number(new URL(route.request().url()).searchParams.get("offset")));
    await new Promise((done) => setTimeout(done, 400));
    await route.continue().catch(() => {});
  });
  const dialog = importer(page);

  for (const long of [false, true]) {
    offsets.length = 0;
    await openImport(page);
    await give(page, "large.longhand", bytes);
    await expect(dialog.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow", "0");
    await context.setOffline(true);
    if (long) {
      await expect(dialog.getByText("What has arrived is kept")).toBeVisible({ timeout: 30_000 });
      await shoot(page, "import-dropped-1440");
      await context.setOffline(false);
      await dialog.getByRole("button", { name: "Try again" }).click();
    } else {
      await page.waitForTimeout(1_500);
      await context.setOffline(false);
    }
    await expect(dialog.getByText("What is in this file")).toBeVisible({ timeout: 40_000 });
    // It started at the beginning once, so what had arrived was not sent again.
    expect(offsets.filter((offset) => offset === 0)).toHaveLength(1);
    expect(new Set(offsets).size).toBe(parts);
    await dialog.getByRole("button", { name: "Choose another file" }).click();
    await page.keyboard.press("Escape");
  }

  // Closing in the middle asks first.
  await openImport(page);
  await give(page, "large.longhand", bytes);
  await expect(dialog.getByRole("progressbar")).toBeVisible();
  await page.keyboard.press("Escape");
  const question = page.getByRole("dialog", { name: "Stop the upload?" });
  await question.getByRole("button", { name: "Keep uploading" }).click();
  await expect(dialog.getByText("What is in this file")).toBeVisible({ timeout: 30_000 });
});

test("damaged and foreign files are refused with words that help", async ({ page, api, allowed }) => {
  allowed.push(/Failed to load resource.* 4\d\d /);
  const book = await richBook(api, `Damaged ${Date.now()}`);
  const bytes = Buffer.from(await bytesOf(api, `/api/projects/${book.id}/backup`));
  const turned = Buffer.from(bytes);
  for (let i = 0; i < 40; i++) turned[Math.floor(bytes.length / 3) + i] ^= 0xff;
  const count = (await api.call<Project[]>("GET", "/api/projects?view=all")).length;
  await openImport(page);
  const says = async (name: string, content: Buffer | string, words: string | RegExp) => {
    await give(page, name, Buffer.from(content));
    await expect(problem(importer(page))).toContainText(words);
  };
  await says("changed.longhand", turned, /nothing was added.*Your books here are not changed\. Try an older backup\./);
  await expect(importer(page).getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(importer(page).getByRole("button", { name: "Choose another file" })).toBeFocused();
  await shoot(page, "import-damaged-1440");
  await says("cut.longhand", bytes.subarray(0, bytes.length - 300), "it did not arrive complete");
  await says("letter.longhand", "Dear Ana", "This is not a Longhand file");
  await says("empty.longhand", "", "This file is empty.");
  await says("broken.docx", "not a zip", /Word/);
  await says("empty.txt", "", "This file is empty.");
  await says("Novel.pages", "x", "Longhand can't read Pages files. Open it in Pages, choose File, Export To, Word");
  await expect(importer(page).getByRole("button", { name: "Try again" })).toHaveCount(0);
  await says("Novel.pdf", "%PDF-1.7", "Longhand can't read PDF files.");
  await says("Novel.doc", "x", "older .doc files");
  await says("Novel.rtf", "x", "Choose a .longhand, .docx, .md or .txt file.");
  expect((await api.call<Project[]>("GET", "/api/projects?view=all")).length).toBe(count);
});

/* ---- Manuscripts ---- */

const bodyOf = async (api: Api, projectId: string) =>
  Promise.all((await api.tree(projectId)).map(async (node) => [node.title, await api.text(node.documentId!)]));
const chaptersIn = (page: Page) => page.getByRole("list", { name: "Chapters to add" }).getByRole("listitem");
async function addAndOpen(page: Page) {
  await importer(page).getByRole("button", { name: "Add to shelf" }).click();
  await importer(page).getByRole("link", { name: "Open the book" }).click();
  await expect(manuscript(page)).toBeVisible();
  return /projects\/([0-9a-f-]{36})/.exec(page.url())![1];
}

test("Word files: the app's own, and one made by hand", async ({ page, api }) => {
  test.setTimeout(120_000);
  const { id } = await api.createBook("Round trip");
  const [first] = await api.tree(id);
  await api.call("PATCH", `/api/nodes/${first.id}`, { title: "Low Water" });
  await api.write(first.id, ["It began with rain.", "“Où est la mer?” she said."]);
  const second = await api.addNode(id, { title: "The Lighthouse" });
  await api.write(second.id, ["Nobody had lit the lamp in years."]);
  await page.goto(`/projects/${id}/details`);
  const exported = await download(page, "Word document");
  await openImport(page);
  await give(page, exported.name, readFileSync(exported.path));
  await expect(importer(page).getByLabel("Book title")).toHaveValue("Round trip");
  const again = await addAndOpen(page);
  expect(await bodyOf(api, again)).toEqual([
    ["Opening pages", "Round trip"],
    ["Low Water", "It began with rain.\n“Où est la mer?” she said."],
    ["The Lighthouse", "Nobody had lit the lamp in years."],
  ]);

  const byHand = wordFile([
    styled("Titel", "The Salt Road"),
    styled("berschrift1", "Chapter 1: Low Water"), p(t("It was ") + t("cold", "<w:b/>") + t(".")), p(t("* * *"), '<w:jc w:val="center"/>'), p(t("Then it rained.")),
    styled("berschrift1", "The Lighthouse"), p(t("Nobody came.")),
  ].join(""));
  await openImport(page);
  await give(page, "draft_final.docx", byHand);
  await expect(importer(page).getByLabel("Book title")).toHaveValue("The Salt Road");
  await expect(chaptersIn(page)).toHaveText([/^Low Water\s*\d+ words$/, /^The Lighthouse\s*2 words$/]);
  await shoot(page, "import-word-1440");
  const made = await addAndOpen(page);
  expect(await bodyOf(api, made)).toEqual([["Low Water", "It was cold.\n* * *\nThen it rained."], ["The Lighthouse", "Nobody came."]]);
  await expect(manuscript(page).locator("strong")).toHaveText("cold");
});

test("Markdown and text files: splitting, another title, and one chapter", async ({ page, api }) => {
  await page.setViewportSize(PHONE);
  await openImport(page);
  await shoot(page, "import-choose-375");
  const dialog = importer(page);
  await give(page, "salt_road.md", Buffer.from("# The Salt Road\n\n## Low Water\n\nIt was *very* cold.\n\n---\n\nThen rain.\n\n## The Lighthouse\n\nNobody came.\n"));
  await expect(dialog.getByLabel("Book title")).toHaveValue("The Salt Road");
  await expect(chaptersIn(page)).toHaveCount(2);
  await dialog.getByLabel("Book title").fill("");
  await dialog.getByRole("button", { name: "Add to shelf" }).click();
  await expect(dialog.getByText("Give the book a title.")).toBeVisible();
  await dialog.getByLabel("Book title").fill("The Longer Salt Road");
  await shoot(page, "import-markdown-375");
  const split = await addAndOpen(page);
  expect(await bodyOf(api, split)).toEqual([["Low Water", "It was very cold.\n* * *\nThen rain."], ["The Lighthouse", "Nobody came."]]);
  await page.goto("/");
  await expect(link(page, "The Longer Salt Road")).toBeVisible();

  await openImport(page);
  await give(page, "north.txt", Buffer.from("Chapter 1\n\nIt began with rain.\n\nChapter Two: The Sea\n\nShe left.\n"));
  await expect(dialog.getByLabel("Book title")).toHaveValue("north");
  await expect(chaptersIn(page)).toHaveText([/^Chapter 1\s*4 words$/, /^The Sea\s*2 words$/]);
  await dialog.getByLabel("Keep as one chapter").check();
  await expect(chaptersIn(page)).toHaveCount(1);
  const whole = await addAndOpen(page);
  expect(await bodyOf(api, whole)).toEqual([["Chapter 1", "Chapter 1\nIt began with rain.\nChapter Two: The Sea\nShe left."]]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});

/* ---- Google Drive. There is no real Google here: see google-preload.mjs. ---- */

test.describe("Google Drive", () => {
  const port = Number(process.env.FAKE_GOOGLE_PORT);
  test.skip(!port, "Run with the preload that google-preload.mjs describes.");
  let google: FakeGoogle;
  let server: Server;

  test.beforeAll(async () => {
    server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks);
      const { "x-real-url": url, "content-range": range } = request.headers as Record<string, string>;
      try {
        const answer = await google.fetch(url, {
          method: request.method, body: request.method === "POST" ? body.toString() : body, headers: range ? { "Content-Range": range } : {},
        });
        response.writeHead(answer.status, Object.fromEntries(answer.headers));
        response.end(Buffer.from(await answer.arrayBuffer()));
      } catch {
        response.destroy();
      }
    });
    await new Promise<void>((ready) => server.listen(port, "127.0.0.1", ready));
  });
  test.afterAll(() => new Promise((done) => server.close(done)));
  test.beforeEach(async ({ api }) => {
    google = new FakeGoogle();
    await api.call("DELETE", "/api/drive").catch(() => {});
  });

  const FOLDER_LINK = `https://drive.google.com/drive/folders/${FOLDER}?usp=sharing`;
  const setup = (page: Page) => page.getByRole("dialog", { name: "Connect Google Drive" });

  /** The three steps, as a writer takes them. The copied script really runs in the fake Google. */
  async function connect(page: Page) {
    const dialog = setup(page);
    await dialog.getByLabel("Link to the folder").fill(FOLDER_LINK);
    await dialog.getByRole("button", { name: "Next" }).click();
    await expect(dialog.getByRole("heading", { name: "Add the script" })).toBeFocused();
    await dialog.getByRole("button", { name: "Copy script" }).click();
    await expect(dialog.getByText("Copied.")).toBeVisible();
    google.deploy(await page.evaluate(() => navigator.clipboard.readText()));
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByLabel("Web app URL").fill(SCRIPT_URL);
    await dialog.getByRole("button", { name: "Check" }).click();
    await expect(dialog.getByText("Connected to “Novel backups”")).toBeVisible();
    // With a time chosen, a first backup would be due at once and add a file of its own.
    await dialog.getByLabel("Automatic backup").selectOption({ label: "Off" });
  }

  test("the three steps check what is typed, and say what is wrong", async ({ page, context, allowed }) => {
    allowed.push(/Failed to load resource.* 4\d\d /);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/settings#backup");
    await page.getByRole("button", { name: "Connect Google Drive" }).click();
    const dialog = setup(page);
    await shoot(page, "drive-step-1-1440");
    for (const wrong of ["", "https://example.com/folders/abc", "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view"]) {
      await dialog.getByLabel("Link to the folder").fill(wrong);
      await dialog.getByRole("button", { name: "Next" }).click();
      await expect(problem(dialog)).toBeVisible();
      await expect(problem(dialog)).not.toContainText(/folder:|Too small|>=/);
      await expect(dialog.getByLabel("Link to the folder")).toBeFocused();
    }
    await dialog.getByLabel("Link to the folder").fill(FOLDER_LINK);
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByRole("button", { name: "Copy script" }).click();
    await expect(dialog.getByText("Copied.")).toBeVisible();
    const script = await page.evaluate(() => navigator.clipboard.readText());
    expect(script).toContain(`"${FOLDER}"`);
    await shoot(page, "drive-step-2-1440");
    await page.setViewportSize(PHONE);
    await shoot(page, "drive-step-2-375");
    await page.setViewportSize({ width: 1440, height: 900 });
    await dialog.getByRole("button", { name: "Next" }).click();

    const address = dialog.getByLabel("Web app URL");
    const fails = async (url: string, words: string | RegExp) => {
      await address.fill(url);
      await dialog.getByRole("button", { name: "Check" }).click();
      await expect(problem(dialog)).toContainText(words);
      await expect(address).toBeFocused();
    };
    await fails("", "Paste the Web app URL first.");
    await fails("https://evil.example/exec", "That is not the Web app URL");
    await fails("http://127.0.0.1:5432/exec", "That is not the Web app URL");
    await fails(SCRIPT_URL.replace("/exec", "/dev"), "test address");
    google.intercept = () => new Response(null, { status: 302, headers: { Location: "https://accounts.google.com/ServiceLogin" } });
    await fails(SCRIPT_URL, "Who has access");
    google.intercept = () => new Response("gone", { status: 404 });
    await fails(SCRIPT_URL, "Google knows no script at that address");
    google.intercept = null;
    google.deployWith("an-older-password");
    await fails(SCRIPT_URL, "older password");
    await shoot(page, "drive-step-3-error-1440");
    google.deploy(script);
    google.sharing = "ANYONE_WITH_LINK";
    await dialog.getByRole("button", { name: "Check" }).click();
    await expect(dialog.getByText("Connected to “Novel backups”")).toBeVisible();
    await expect(dialog.getByText("Other people can open this folder.")).toBeVisible();
    await shoot(page, "drive-shared-1440");
    await dialog.getByLabel("Automatic backup").selectOption({ label: "Off" });
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(page.getByText("Other people can open this folder.").filter({ visible: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /Novel backups/ })).toHaveAttribute("href", `https://drive.google.com/drive/folders/${FOLDER}`);
  });

  test("the time for automatic backup is kept", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/settings#backup");
    await page.getByRole("button", { name: "Connect Google Drive" }).click();
    await connect(page);
    await setup(page).getByRole("button", { name: "Done" }).click();
    await expect(setup(page)).toHaveCount(0);
    // The closed dialog stays in the page, with a field of the same name.
    const auto = page.getByLabel("Automatic backup").filter({ visible: true });
    await expect(auto).toHaveValue("");
    await auto.selectOption({ label: "Every 6 hours" });
    await expect(page.getByText(/^Saved\./)).toBeVisible();
    await page.reload();
    await expect(auto.locator("option:checked")).toHaveText("Every 6 hours");
    await auto.selectOption({ label: "Off" });
    await expect(page.getByText(/^Saved\./)).toBeVisible();
  });

  test("back up, fail, retry, restore, import a Word file and disconnect", async ({ page, context, api, allowed }) => {
    test.setTimeout(180_000);
    allowed.push(/Failed to load resource.* 4\d\d /);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const title = `In the cloud ${Date.now()}`;
    const book = await richBook(api, title, noise);
    const before = await contents(api, book.id);

    // Until Google Drive is set up, that is the only thing to press.
    await page.goto(`/projects/${book.id}/details`);
    const box = page.getByRole("group", { name: /to Google Drive/ });
    await expect(box.getByRole("button")).toHaveCount(1);
    await box.getByRole("button", { name: "Set up Google Drive" }).click();
    await connect(page);
    google.intercept = async (url) => {
      if (url.host === "www.googleapis.com") await new Promise((done) => setTimeout(done, 1_800));
      return undefined;
    };
    await setup(page).getByRole("button", { name: "Done" }).click();
    await box.getByRole("button", { name: "Back up this book" }).click();
    await expect(box.getByRole("progressbar")).toBeVisible();
    await expect(box.getByText(/MB of \d/)).toBeVisible();
    await box.scrollIntoViewIfNeeded();
    await shoot(page, "drive-progress-1440");
    await expect(box.getByText("Saved in Google Drive")).toBeVisible({ timeout: 40_000 });
    google.intercept = null;
    expect(google.files.map((file) => file.name)).toEqual([expect.stringMatching(new RegExp(`^${title} \\d{4}-\\d\\d-\\d\\d \\d\\d\\.\\d\\d\\.longhand$`))]);
    await box.getByRole("button", { name: "Save as Word" }).click();
    await expect.poll(() => google.files.length, { timeout: 30_000 }).toBe(2);
    expect(google.files[1].name).toMatch(/\.docx$/);

    // Everything, with a full Drive first.
    await page.goto("/settings#backup");
    await expect(page.getByText("None yet")).toBeVisible();
    google.intercept = (url) => (url.host === "www.googleapis.com" ? new Response('{"error":"storageQuotaExceeded"}', { status: 403 }) : undefined);
    await page.getByRole("button", { name: "Back up everything" }).click();
    const failed = page.getByRole("listitem").filter({ hasText: "All books" }).first();
    await expect(failed).toContainText("Your Google storage is full.", { timeout: 40_000 });
    await shoot(page, "drive-failed-1440");
    expect(google.files).toHaveLength(2);
    google.intercept = null;
    await failed.getByRole("button", { name: "Retry" }).click();
    await expect(failed).toContainText("Saved in Google Drive", { timeout: 60_000 });
    expect(google.files).toHaveLength(3);
    await expect(page.getByText("None yet")).toHaveCount(0);

    // Back from the folder.
    google.add("Chapters from Ana.docx", wordFile(styled("berschrift1", "The Sea") + p(t("She left."))), { mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    google.add("photo.jpg", Buffer.from("x"), { mimeType: "image/jpeg" });
    await page.setViewportSize(PHONE);
    await page.getByRole("button", { name: "Restore from Google Drive" }).click();
    await expect(page.getByRole("button", { name: /^Open ?: Chapters from Ana.docx$/ })).toBeVisible();
    await expect(page.getByText("photo.jpg")).toHaveCount(0);
    await page.getByRole("button", { name: /^Open ?: Chapters from Ana.docx$/ }).scrollIntoViewIfNeeded();
    await shoot(page, "drive-files-375");
    await page.setViewportSize({ width: 1440, height: 900 });
    await api.startFresh();
    await page.getByRole("button", { name: new RegExp(`^Open ?: ${title} .*longhand$`) }).click();
    const dialog = importer(page);
    await expect(dialog.getByText("An earlier copy")).toBeVisible({ timeout: 30_000 });
    await dialog.getByRole("button", { name: "Add to shelf" }).click();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(page.getByText("1 book is on your shelf.")).toBeVisible();
    const [back] = await api.call<Project[]>("GET", "/api/projects?view=active");
    expect(await contents(api, back.id)).toEqual(before);
    await page.getByRole("button", { name: /^Open ?: Chapters from Ana.docx$/ }).click();
    await expect(dialog.getByLabel("Book title")).toHaveValue("Chapters from Ana");
    const fromAna = await addAndOpen(page);
    expect(await bodyOf(api, fromAna)).toEqual([["The Sea", "She left."]]);

    // Longhand can only add files. Disconnecting leaves them there.
    await page.goto("/settings#backup");
    await page.getByRole("button", { name: "Disconnect" }).click();
    await page.getByRole("dialog", { name: "Disconnect Google Drive?" }).getByRole("button", { name: "Disconnect" }).click();
    await expect(page.getByRole("button", { name: "Connect Google Drive" })).toBeVisible();
    expect(google.files).toHaveLength(5);
    await page.goto(`/projects/${back.id}/details`);
    await expect(box.getByRole("button", { name: "Back up this book" })).toHaveCount(0);
    await box.getByRole("button", { name: "Set up Google Drive" }).click();
    await expect(setup(page)).toBeVisible();
  });
});
