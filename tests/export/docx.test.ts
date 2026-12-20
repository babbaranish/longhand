import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { JSONContent } from "@tiptap/core";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import type { Project, TreeNode } from "@/lib/types";
import { type BookImage, buildBook } from "@/server/export/model";
import { toDocx } from "@/server/export/docx";

const run = promisify(execFile);

/** Writes the bytes to a temporary file, runs unzip on it and removes the folder again. */
async function unzip(bytes: Uint8Array, args: (file: string) => string[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "longhand-docx-"));
  try {
    const file = join(dir, "book.docx");
    await writeFile(file, bytes);
    const { stdout } = await run("unzip", args(file), { maxBuffer: 64 * 1024 * 1024 });
    return stdout;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const readEntry = (bytes: Uint8Array, name: string) => unzip(bytes, (file) => ["-p", file, name]);
const listEntries = (bytes: Uint8Array) => unzip(bytes, (file) => ["-Z1", file]);

const project = {
  id: "p1",
  title: "The Book",
  subtitle: "A Novel",
  description: "",
  synopsis: "",
  type: "novel",
  genre: "",
  status: "drafting",
  cloth: "bottle",
  targetWords: null,
  wordCount: 0,
  coverAssetId: null,
  chapterCount: 0,
  frontMatter: { author: "Ada", copyright: "Copyright 2026 Ada", dedication: "For Mum" },
  lastOpenedAt: null,
  archivedAt: null,
  deletedAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
} satisfies Project;

function node(id: string, overrides: Partial<TreeNode>): TreeNode {
  return {
    id,
    projectId: "p1",
    parentId: null,
    section: "body",
    kind: "chapter",
    title: "",
    description: "",
    notes: "",
    status: null,
    documentId: id,
    position: 0,
    wordCount: 0,
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

const text = (value: string, marks?: JSONContent["marks"]): JSONContent => ({ type: "text", text: value, marks });
const p = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });

describe("toDocx", () => {
  let bytes: Uint8Array;
  let image: BookImage;

  beforeAll(async () => {
    const webp = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#884422" } })
      .webp()
      .toBuffer();
    image = { bytes: new Uint8Array(webp), width: 40, height: 20 };

    const tree = [
      node("fp", { section: "front", kind: "page", title: "Foreword" }),
      node("part", { kind: "part", title: "Part One", position: 1 }),
      node("ch1", { parentId: "part", title: "The Harbour" }),
      node("loose", { title: "", position: 2 }),
      node("bk", { section: "back", kind: "page", title: "Notes" }),
    ];
    const contents = new Map<string, JSONContent>([
      ["fp", { type: "doc", content: [p(text("Front <&> text"))] }],
      [
        "ch1",
        {
          type: "doc",
          content: [
            { type: "heading", attrs: { level: 1 }, content: [text("Inner heading")] },
            p(text("Bold", [{ type: "bold" }]), text(" and <&> plain")),
            { type: "image", attrs: { assetId: "img", alt: "" } },
            { type: "sceneBreak" },
            p(text("After the break.")),
          ],
        },
      ],
      ["loose", { type: "doc", content: [p(text("Loose chapter."))] }],
      ["bk", { type: "doc", content: [p(text("Back text."))] }],
    ]);
    const book = buildBook(project, tree, contents, new Map([["img", image]]));
    bytes = await toDocx(book);
  });

  it("writes the title page, chapter headings with page breaks and a contents field", async () => {
    const xml = await readEntry(bytes, "word/document.xml");
    expect(xml).toContain(">Chapter 1<");
    expect(xml).toContain(">The Harbour<");
    expect(xml).toContain(">Chapter 2<");
    expect(xml).toContain('w:val="Heading1"');
    expect(xml).toContain("<w:pageBreakBefore/>");
    expect(xml).toMatch(/TOC[^<]*1-1/);
  });

  it("writes bold runs and escapes text", async () => {
    const xml = await readEntry(bytes, "word/document.xml");
    expect(xml).toContain("<w:b/>");
    expect(xml).toContain("Front &lt;&amp;&gt; text");
    expect(xml).toContain("&lt;&amp;&gt; plain");
  });

  it("embeds the image as png and sets Georgia and the document properties", async () => {
    const entries = await listEntries(bytes);
    expect(entries).toMatch(/word\/media\/.*\.png/);
    const styles = await readEntry(bytes, "word/styles.xml");
    expect(styles).toContain("Georgia");
    const core = await readEntry(bytes, "docProps/core.xml");
    expect(core).toContain(">The Book<");
    expect(core).toContain(">Ada<");
  });
});

/** The paragraph (text between two <w:p> starts) that contains the given text. */
const paragraphOf = (xml: string, text: string) => xml.split("<w:p>").find((part) => part.includes(text)) ?? "";

async function partsOf(tree: TreeNode[], contents: Map<string, JSONContent>) {
  const bytes = await toDocx(buildBook(project, tree, contents, new Map()));
  return {
    doc: await readEntry(bytes, "word/document.xml"),
    numbering: await readEntry(bytes, "word/numbering.xml"),
  };
}

describe("toDocx print rules", () => {
  it("numbers only the first paragraph of a list item and starts an ordered list at its start value", async () => {
    const tree = [node("ch", { position: 0 })];
    const contents = new Map<string, JSONContent>([
      [
        "ch",
        {
          type: "doc",
          content: [
            {
              type: "orderedList",
              attrs: { start: 5 },
              content: [
                { type: "listItem", content: [p(text("First")), p(text("First more"))] },
                { type: "listItem", content: [p(text("Second"))] },
              ],
            },
          ],
        },
      ],
    ]);
    const { doc, numbering } = await partsOf(tree, contents);
    expect(numbering).toContain('<w:start w:val="5"/>');
    expect(doc.split("<w:numPr>").length - 1).toBe(2);
    expect(paragraphOf(doc, "First more")).not.toContain("<w:numPr>");
    expect(paragraphOf(doc, "First more")).toContain("<w:ind w:left=");
  });

  it("starts an untitled back page on a new page", async () => {
    const tree = [node("bk", { section: "back", kind: "page", title: "" })];
    const contents = new Map<string, JSONContent>([["bk", { type: "doc", content: [p(text("Untitled back"))] }]]);
    const { doc } = await partsOf(tree, contents);
    expect(paragraphOf(doc, "Untitled back")).toContain("<w:pageBreakBefore/>");
  });

  it("prints one scene break when a scene ends with one", async () => {
    const tree = [node("ch", { position: 0 }), node("s1", { kind: "scene", parentId: "ch" })];
    const contents = new Map<string, JSONContent>([
      ["ch", { type: "doc", content: [p(text("One.")), { type: "sceneBreak" }] }],
      ["s1", { type: "doc", content: [p(text("Two."))] }],
    ]);
    const { doc } = await partsOf(tree, contents);
    expect(doc.split("* * *").length - 1).toBe(1);
  });

  it("keeps a blank paragraph between two paragraphs", async () => {
    const tree = [node("ch", { position: 0 })];
    const contents = new Map<string, JSONContent>([
      ["ch", { type: "doc", content: [p(text("Alpha.")), { type: "paragraph" }, p(text("Beta."))] }],
    ]);
    const { doc } = await partsOf(tree, contents);
    const between = doc.slice(doc.indexOf("Alpha."), doc.indexOf("Beta."));
    // Word writes an empty paragraph as <w:p/>, so count both forms.
    expect((between.match(/<w:p[>/ ]/g) ?? []).length).toBe(2);
  });

  it("marks a mostly Hebrew or Arabic paragraph as bidirectional and leaves English alone", async () => {
    const tree = [node("ch", { position: 0 })];
    const contents = new Map<string, JSONContent>([
      ["ch", { type: "doc", content: [p(text("שלום עולם")), p(text("Hello"))] }],
    ]);
    const { doc } = await partsOf(tree, contents);
    expect(paragraphOf(doc, "שלום עולם")).toContain("<w:bidi/>");
    expect(paragraphOf(doc, "Hello")).not.toContain("<w:bidi/>");
  });
});
