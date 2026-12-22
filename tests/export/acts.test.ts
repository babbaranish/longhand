import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JSONContent } from "@tiptap/core";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import type { NodeKind, Project, Section, TreeNode } from "@/lib/types";
import { toDocx } from "@/server/export/docx";
import { toEpub } from "@/server/export/epub";
import { bookHtml, bookSections } from "@/server/export/html";
import { buildBook } from "@/server/export/model";
import { toPdf } from "@/server/export/pdf";
import { toTxt } from "@/server/export/txt";

const project = {
  id: "p", title: "The Book", subtitle: "", description: "", synopsis: "", type: "novel", genre: "", status: "drafting",
  cloth: "bottle", targetWords: null, wordCount: 0, chapterCount: 4, coverAssetId: null, frontMatter: {}, lastOpenedAt: null,
  archivedAt: null, deletedAt: null, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
} satisfies Project;

/** Every node carries a summary, notes and a status, which must never be printed. */
const node = (
  id: string, kind: NodeKind, position: number, parentId: string | null, title: string, section: Section = "body",
): TreeNode => ({
  id, projectId: "p", parentId, section, kind, title, description: "SECRET summary", notes: "SECRET notes", status: "revising",
  position, wordCount: 0, documentId: id, updatedAt: "",
});

// Plot points share their positions with the text beside them.
const tree = [
  node("intro", "page", 0, null, "Preface", "front"),
  node("a1", "act", 0, null, "The Arrival"), node("plot-a", "plot", 0, "a1", "SECRET in act"),
  node("c1", "chapter", 0, "a1", "Harbour"), node("plot-c", "plot", 0, "c1", "SECRET in chapter"),
  node("s1", "scene", 0, "c1", "Scene title"), node("s2", "scene", 1, "c1", "Scene title"),
  node("plot-0", "plot", 0, null, "SECRET first"), node("plot-1", "plot", 1, null, "SECRET second"),
  node("c2", "chapter", 1, null, "Between"), node("c3", "chapter", 2, null, "Also between"),
  node("p1", "part", 3, null, "The Long Winter"), node("plot-p", "plot", 0, "p1", "SECRET in part"),
  node("c4", "chapter", 0, "p1", "Ice"),
];
const doc = (text: string): JSONContent => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const contents = new Map(tree.map((n) => [n.id, doc(n.kind === "plot" ? "SECRET text" : `Text of ${n.id}.`)]));
const book = buildBook(project, tree, contents, new Map());

const IN_ORDER = [
  "Preface", "Text of intro.", "The Arrival", "Chapter 1", "Harbour", "Text of c1.", "Text of s1.", "Text of s2.",
  "Chapter 2", "Between", "Text of c2.", "Chapter 3", "Also between", "Text of c3.", "The Long Winter", "Chapter 4", "Ice", "Text of c4.",
];
function expectInOrder(text: string) {
  let at = 0;
  for (const words of IN_ORDER) {
    const found = text.indexOf(words, at);
    expect(found, words).toBeGreaterThanOrEqual(at);
    at = found + words.length;
  }
  expect(text).not.toMatch(/SECRET|revising|Scene title/i);
}

describe("a book with acts, parts, scenes and plot points", () => {
  it("prints an act like a part, and numbers chapters across both", () => {
    expect(book.parts.map((part) => [part.title, part.chapters.map((c) => `${c.number} ${c.id}`)])).toEqual([
      ["The Arrival", ["1 c1"]], [null, ["2 c2", "3 c3"]], ["The Long Winter", ["4 c4"]],
    ]);
    expect(bookSections(book).filter((s) => s.kind === "part").map((s) => s.title)).toEqual(["The Arrival", "The Long Winter"]);
  });

  it("keeps the chapters of a deleted act out", () => {
    const left = buildBook(project, tree.filter((n) => n.id !== "a1"), contents, new Map());
    expect(left.parts.flatMap((part) => part.chapters.map((c) => c.id))).toEqual(["c2", "c3", "c4"]);
  });

  it("is complete in plain text", () => expectInOrder(toTxt(book)));

  it("is complete in the pages the PDF is made from", () => {
    const html = bookHtml(book);
    expectInOrder(html.slice(html.lastIndexOf("</table>")).replace(/<[^>]+>/g, " "));
    expect(html).not.toContain("SECRET");
  });

  it("is complete in Word", async () => {
    const dir = mkdtempSync(join(tmpdir(), "longhand-acts-"));
    try {
      const file = join(dir, "book.docx");
      writeFileSync(file, await toDocx(book));
      const xml = execFileSync("unzip", ["-p", file, "word/document.xml"], { encoding: "utf8" });
      expectInOrder(xml.replace(/<[^>]+>/g, " "));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("is complete in EPUB, in spine order", async () => {
    const files = unzipSync(await toEpub(book));
    const pages = Object.keys(files).filter((name) => /^OEBPS\/p\d+\.xhtml$/.test(name)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
    const xhtml = pages.map((name) => new TextDecoder().decode(files[name])).join("\n");
    expectInOrder(xhtml.replace(/<[^>]+>/g, " "));
  });

  it.skipIf(!existsSync("/Applications/Google Chrome.app"))("makes a PDF", { timeout: 90_000 }, async () => {
    const bytes = await toPdf(book);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
  });
});
