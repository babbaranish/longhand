import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import type { Draft } from "@/lib/types";
import { ORIGIN } from "./env";
import { download } from "./files";
import { expect, SIGNED_OUT, test } from "./fixtures";

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("utf8");

test("an e-book is named after the book, opens as a book and holds its chapters in order", async ({ page, api }) => {
  test.setTimeout(120_000);
  const { id } = await api.createBook("Été & <The Coast>", { frontMatter: { author: "Test Writer" } });
  const [loose] = await api.tree(id);
  await api.call("PATCH", `/api/nodes/${loose.id}`, { deleted: true });
  const act = await api.addNode(id, { kind: "act", title: "The Departure" });
  const first = await api.addNode(id, { parentId: act.id, title: "Low Water" });
  await api.write(first.id, ["It began with rain.", "She said, “Où est la mer?” and laughed."]);
  const scene = await api.addNode(id, { parentId: first.id, kind: "scene", title: "The inn" });
  await api.write(scene.id, ["The inn was full, and Ann & Inés <3 the sea."]);
  const second = await api.addNode(id, { parentId: act.id, title: "The Lighthouse" });
  await api.write(second.id, ["Nobody had lit the lamp in years."]);
  const draft = await api.call<Draft>("POST", `/api/nodes/${second.id}/drafts`, { name: "Her side" });
  await api.write(draft.id, ["The other telling."]);
  const deleted = await api.addNode(id, { title: "Cut Chapter" });
  await api.write(deleted.id, ["This must not be printed."]);
  await api.call("PATCH", `/api/nodes/${deleted.id}`, { deleted: true });

  await page.goto(`/projects/${id}/details`);
  await expect(page.getByText("For Kindle, Apple Books and other readers.")).toBeVisible();
  const { name, path } = await download(page, "E-book");
  expect(name).toBe("Été & The Coast.epub");

  // The OCF rules: mimetype is the first entry of the zip and is stored, not compressed.
  const bytes = readFileSync(path);
  expect(bytes.subarray(30, 38).toString()).toBe("mimetype");
  expect(bytes.readUInt16LE(8)).toBe(0);
  const files = unzipSync(new Uint8Array(bytes));
  expect(text(files.mimetype)).toBe("application/epub+zip");

  // Chapters in reading order, as the package file's spine lists them.
  const opfName = Object.keys(files).find((name) => name.endsWith(".opf"))!;
  const opf = text(files[opfName]);
  const folder = opfName.slice(0, opfName.lastIndexOf("/") + 1);
  const hrefs = new Map([...opf.matchAll(/<item\b[^>]*>/g)].map(([tag]) => [/\bid="([^"]+)"/.exec(tag)![1], /\bhref="([^"]+)"/.exec(tag)![1]]));
  const chapters = [...opf.matchAll(/<itemref\b[^>]*\bidref="([^"]+)"/g)].map(([, idref]) => folder + hrefs.get(idref));
  expect(chapters.length).toBeGreaterThan(0);

  // The browser's own XML parser reads the package file and every chapter, and reports no error.
  const sources: [string, string][] = [[opf, "application/xml"], ...chapters.map((name): [string, string] => [text(files[name]), "application/xhtml+xml"])];
  const parsed = await page.evaluate(
    (documents: [string, string][]) =>
      documents.map(([source, type]) => {
        const doc = new DOMParser().parseFromString(source, type as DOMParserSupportedType);
        return { errors: doc.getElementsByTagName("parsererror").length, text: doc.documentElement.textContent ?? "" };
      }),
    sources,
  );
  expect(parsed.map((each) => each.errors), "parse errors").toEqual(parsed.map(() => 0));
  expect(parsed[0].text).toContain("Été & <The Coast>");

  const body = parsed.slice(1).map((each) => each.text).join("\n");
  const inOrder = ["It began with rain.", "She said, “Où est la mer?” and laughed.", "The inn was full, and Ann & Inés <3 the sea.", "Nobody had lit the lamp in years."];
  const at = inOrder.map((part) => body.indexOf(part));
  expect(at, "chapter text").not.toContain(-1);
  expect(at, "chapter text in order").toEqual([...at].sort((a, b) => a - b));

  const everything = Object.values(files).map(text).join("\n");
  for (const hidden of ["This must not be printed.", "The other telling.", "Her side", "Cut Chapter"]) expect(everything, hidden).not.toContain(hidden);
});

test("a signed-out request gets no e-book", async ({ api, playwright }) => {
  const { id } = await api.createBook("Private");
  const signedOut = await playwright.request.newContext({ baseURL: ORIGIN, storageState: SIGNED_OUT });
  try {
    const response = await signedOut.get(`/api/projects/${id}/export?format=epub`);
    expect(response.status()).toBe(401);
    expect(response.headers()["content-disposition"]).toBeUndefined();
    expect((await response.body()).subarray(0, 2).toString()).not.toBe("PK");
  } finally {
    await signedOut.dispose();
  }
});
