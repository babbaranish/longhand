import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import type { Draft, Project } from "@/lib/types";
import { docxText, download, pdfText } from "./files";
import { SCREENS_DIR } from "./env";
import { expect, test } from "./fixtures";
import { savedStatus, UNREACHABLE } from "./workspace";
/** Every file inside an EPUB (a zip), as text. */
const epubText = (path: string) => Object.values(unzipSync(new Uint8Array(readFileSync(path)))).map((bytes) => Buffer.from(bytes).toString("utf8")).join("\n");

test("book details save by themselves and are kept", async ({ page, api }) => {
  const { id } = await api.createBook("Draft Title");
  await page.goto(`/projects/${id}/details`);
  await page.getByLabel("Title", { exact: true }).fill("The Salt Road");
  await page.getByLabel("Subtitle").fill("A Story of the Coast");
  await page.getByLabel("Genre").fill("Historical");
  await page.getByLabel("Status").selectOption("Editing");
  await page.getByLabel("Target words").fill("90000");
  await page.getByLabel("Synopsis").fill("Two sisters walk north.\n\nOnly one returns.");
  await page.getByLabel("Synopsis").blur();
  await expect(savedStatus(page)).toBeVisible();
  const read = async () => (await api.call<Project[]>("GET", "/api/projects?view=active")).find((book) => book.id === id);
  await expect.poll(read).toMatchObject({
    title: "The Salt Road", subtitle: "A Story of the Coast", genre: "Historical", status: "editing", targetWords: 90_000,
    synopsis: "Two sisters walk north.\n\nOnly one returns.",
  });
  await page.reload();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("The Salt Road");
  await expect(page.getByLabel("Synopsis")).toHaveValue("Two sisters walk north.\n\nOnly one returns.");
  await page.getByLabel("Title", { exact: true }).fill("");
  await page.getByLabel("Title", { exact: true }).blur();
  await expect(page.getByLabel("Title", { exact: true })).toHaveAttribute("aria-invalid", "true");
  expect((await read())?.title).toBe("The Salt Road");
});

test("an author that failed to save once is not lost when the copyright is edited", async ({ page, api, allowed }) => {
  allowed.push(/Failed to load resource.* 500 /);
  const { id } = await api.createBook("Printed pages");
  await page.goto(`/projects/${id}/details`);
  await page.route(`**/api/projects/${id}`, (route) => route.fulfill({ status: 500, body: "broken" }), { times: 1 });
  const failed = page.waitForResponse((response) => response.status() === 500);
  await page.getByLabel("Author name").fill("Ines Duarte");
  await page.getByLabel("Author name").blur();
  await failed;
  await page.getByLabel("Copyright").fill("Copyright 2026 Ines Duarte");
  await page.getByLabel("Copyright").blur();
  const read = async () => (await api.call<Project[]>("GET", "/api/projects?view=active")).find((book) => book.id === id)?.frontMatter;
  await expect.poll(read, { timeout: 40_000 }).toEqual({ author: "Ines Duarte", copyright: "Copyright 2026 Ines Duarte" });
  await page.reload();
  await expect(page.getByLabel("Author name")).toHaveValue("Ines Duarte");
  await expect(page.getByLabel("Copyright")).toHaveValue("Copyright 2026 Ines Duarte");
});

test("TXT, Word, PDF and e-book downloads are named after the book and hold its text", async ({ page, api }) => {
  test.setTimeout(120_000);
  const { id } = await api.createBook("Été: The \"Salt\" Road", { frontMatter: { author: "Test Writer" } });
  const [first] = await api.tree(id);
  await api.write(first.id, ["It began with rain.", "She said, “Où est la mer?” and laughed."]);
  const second = await api.addNode(id, { title: "The Lighthouse" });
  await api.write(second.id, ["Nobody had lit the lamp in years."]);
  const deleted = await api.addNode(id, { title: "Cut Chapter" });
  await api.write(deleted.id, ["This must not be printed."]);
  await api.call("PATCH", `/api/nodes/${deleted.id}`, { deleted: true });
  await page.goto(`/projects/${id}/details`);

  for (const [row, extension, read] of [
    ["Plain text", "txt", (path: string) => readFileSync(path, "utf8")],
    ["Word document", "docx", docxText],
    ["PDF", "pdf", pdfText],
    ["E-book", "epub", epubText],
  ] as const) {
    const file = await download(page, row);
    // A colon and quotation marks cannot be in a file name.
    expect(file.name).toBe(`Été The Salt Road.${extension}`);
    const text = read(file.path);
    for (const part of ["It began with rain.", "“Où est la mer?”", "The Lighthouse", "Nobody had lit the lamp in years.", "Test Writer"]) {
      expect(text, `${extension} holds ${part}`).toContain(part);
    }
    expect(text).not.toContain("This must not be printed.");
  }
});

test("exports hold acts, scenes and the primary draft only", async ({ page, api }) => {
  test.setTimeout(120_000);
  const { id } = await api.createBook("Two Takes", { frontMatter: { acknowledgements: "Thanks to Ana." } });
  const [loose] = await api.tree(id);
  await api.call("PATCH", `/api/nodes/${loose.id}`, { deleted: true });
  const act = await api.addNode(id, { kind: "act", title: "The Departure" });
  const chapter = await api.addNode(id, { parentId: act.id, title: "Low Water" });
  await api.write(chapter.id, ["The first telling."]);
  const scene = await api.addNode(id, { parentId: chapter.id, kind: "scene", title: "The inn" });
  await api.write(scene.id, ["The inn was full."]);
  const plot = await api.addNode(id, { parentId: act.id, kind: "plot", title: "Secret plan" });
  await api.call("PATCH", `/api/nodes/${plot.id}`, { description: "He did it." });
  const second = await api.call<Draft>("POST", `/api/nodes/${chapter.id}/drafts`, { name: "Her side" });
  await api.write(second.id, ["The second telling."]);
  await page.goto(`/projects/${id}/details`);

  for (const [primary, other] of [["The first telling.", "The second telling."], ["The second telling.", "The first telling."]]) {
    for (const [row, read] of [["Plain text", (path: string) => readFileSync(path, "utf8")], ["Word document", docxText], ["PDF", pdfText]] as const) {
      // Without spaces: macOS reads one in the PDF wherever two letters are set close together.
      const bare = (words: string) => words.replace(/\s/g, "");
      const text = bare(read((await download(page, row)).path));
      const at = ["The Departure", "Low Water", primary, "The inn was full.", "Thanks to Ana."].map((part) => text.lastIndexOf(bare(part)));
      expect(at, row).toEqual([...at].sort((a, b) => a - b));
      expect(at, row).not.toContain(-1);
      for (const hidden of [other, "Secret plan", "He did it.", "Her side"]) expect(text, row).not.toContain(bare(hidden));
    }
    await api.call("PATCH", `/api/documents/${second.id}`, { isPrimary: true });
  }
});

test("a target that is not a number is never saved as empty", async ({ page, api }) => {
  const { id } = await api.createBook("Target", { targetWords: 80_000 });
  await page.goto(`/projects/${id}/details`);
  const read = async () => (await api.call<Project[]>("GET", "/api/projects?view=active")).find((book) => book.id === id)!.targetWords;
  const field = page.getByLabel("Target words");
  for (const [typed, says] of [["12-", "Use a whole number, or leave it empty."], ["-", "Use a whole number, or leave it empty."], ["1.5", "Use a whole number, or leave it empty."], ["5000001", "Use 5,000,000 or less."], ["0", "Use 1 or more."]]) {
    await field.fill("");
    await field.pressSequentially(typed);
    await field.blur();
    await expect(page.getByText(says), typed).toBeVisible();
    await expect(field).toHaveValue(typed);
    await expect(field).toHaveAttribute("aria-invalid", "true");
    // Longer than the wait before a save.
    await page.waitForTimeout(1_200);
    expect(await read(), typed).not.toBeNull();
    expect(await read(), typed).not.toBe(Number(typed));
  }
  await field.fill("90,000");
  await field.blur();
  await expect(field).not.toHaveAttribute("aria-invalid", "true");
  await expect.poll(read).toBe(90_000);
  await field.fill("");
  await field.blur();
  await expect.poll(read).toBeNull();
});

test("two windows with the same synopsis: neither text is lost", async ({ page, openBrowser, api, allowed }) => {
  allowed.push(/Failed to load resource.* 409 /);
  const { id } = await api.createBook("Two windows", { synopsis: "First." });
  const other = await (await openBrowser()).newPage();
  for (const each of [page, other]) await each.goto(`/projects/${id}/details`);
  const read = async () => (await api.call<Project[]>("GET", "/api/projects?view=active")).find((book) => book.id === id)!.synopsis;
  const box = page.getByRole("alert").filter({ hasText: "another device" });

  for (const [choice, kept] of [["Keep my text", "Mine 1."], ["Use this text", "Theirs 2."]]) {
    const round = kept.match(/\d/)![0];
    await other.reload();
    await other.getByLabel("Synopsis").fill(`Theirs ${round}.`);
    await other.getByLabel("Synopsis").blur();
    await expect.poll(read).toBe(`Theirs ${round}.`);
    await page.getByLabel("Synopsis").fill(`Mine ${round}.`);
    await page.getByLabel("Synopsis").blur();
    await expect(box).toContainText(`Theirs ${round}.`);
    await expect(page.getByLabel("Synopsis")).toHaveValue(`Mine ${round}.`);
    expect(await read()).toBe(`Theirs ${round}.`);
    if (round === "1") await page.screenshot({ path: `${SCREENS_DIR}/details-two-windows-1440.png` });
    await box.getByRole("button", { name: choice }).click();
    await expect(box).toHaveCount(0);
    await expect(page.getByLabel("Synopsis")).toHaveValue(kept);
    await expect.poll(read).toBe(kept);
    await expect(savedStatus(page)).toBeVisible();
  }
});

test("a deleted chapter comes back from book details", async ({ page, api }) => {
  const { id } = await api.createBook("Restores");
  const chapter = await api.addNode(id, { title: "Lost Chapter" });
  await api.write(chapter.id, ["Still here."]);
  await api.call("PATCH", `/api/nodes/${chapter.id}`, { deleted: true });
  await page.goto(`/projects/${id}/details`);
  await page.getByRole("button", { name: "Restore Lost Chapter" }).click();
  await expect(page.getByText("Nothing is deleted.")).toBeVisible();
  expect((await api.tree(id)).map((node) => node.title)).toContain("Lost Chapter");
  expect(await api.text(chapter.id)).toBe("Still here.");
});

test("text left by a crash and a newer value from another browser are both shown", async ({ page, context, api, allowed }) => {
  allowed.push(UNREACHABLE);
  const { id } = await api.createBook("Two versions", { synopsis: "First synopsis.", subtitle: "First subtitle" });
  await page.goto(`/projects/${id}/details`);
  await page.route(`**/api/projects/${id}`, (route) => route.abort());
  await page.getByLabel("Synopsis").fill("Synopsis written before the crash.");
  await page.getByLabel("Subtitle").fill("Subtitle before the crash");
  await page.waitForTimeout(500);
  const cdp = await context.newCDPSession(page);
  const crashed = page.waitForEvent("crash");
  cdp.send("Page.crash").catch(() => {});
  await crashed;
  await page.close();
  await api.call("PATCH", `/api/projects/${id}`, { synopsis: "Synopsis from the other browser.", subtitle: "Subtitle from the other browser" });

  const again = await context.newPage();
  await again.goto(`/projects/${id}/details`);
  const note = (text: string) => again.getByRole("alert").filter({ hasText: text });
  await expect(note("Synopsis written before the crash.")).toBeVisible();
  await expect(note("Subtitle before the crash")).toBeVisible();
  await expect(again.getByLabel("Synopsis")).toHaveValue("Synopsis from the other browser.");
  const read = async () => (await api.call<Project[]>("GET", "/api/projects?view=active")).find((book) => book.id === id)!;
  expect(await read()).toMatchObject({ synopsis: "Synopsis from the other browser.", subtitle: "Subtitle from the other browser" });
  await again.screenshot({ path: `${SCREENS_DIR}/details-two-versions-light-1440.png`, fullPage: true });

  await note("Synopsis written before the crash.").getByRole("button", { name: "Use this text" }).click();
  await note("Subtitle before the crash").getByRole("button", { name: "Discard" }).click();
  await expect(again.getByRole("alert").filter({ hasText: "before the crash" })).toHaveCount(0);
  await expect.poll(read).toMatchObject({ synopsis: "Synopsis written before the crash.", subtitle: "Subtitle from the other browser" });
  await again.reload();
  await expect(again.getByLabel("Synopsis")).toHaveValue("Synopsis written before the crash.");
  await expect(again.getByLabel("Subtitle")).toHaveValue("Subtitle from the other browser");
  await expect(again.getByRole("alert").filter({ hasText: "before the crash" })).toHaveCount(0);
});

test("images are never kept by the browser", async ({ page, api }) => {
  const { id } = await api.createBook("Cover");
  await page.goto(`/projects/${id}/details`, { waitUntil: "networkidle" });
  const [response] = await Promise.all([
    page.waitForResponse((each) => /\/api\/assets\/[0-9a-f-]{36}/.test(each.url())),
    page.locator("input[type=file]").first().setInputFiles({
      name: "cover.png", mimeType: "image/png",
      buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"),
    }),
  ]);
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
});
