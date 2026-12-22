import type { JSONContent } from "@tiptap/core";
import { unzipSync } from "fflate";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import type { Project, TreeNode } from "@/lib/types";
import { toEpub } from "@/server/export/epub";
import { type BookImage, buildBook } from "@/server/export/model";

const project = {
  id: "7f1c2a3e-0000-4000-8000-000000000001",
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
  updatedAt: "2026-12-02T10:00:00.123Z",
} satisfies Project;

function node(id: string, overrides: Partial<TreeNode>): TreeNode {
  return {
    id,
    projectId: project.id,
    parentId: null,
    section: "body",
    kind: "chapter",
    title: "",
    position: 0,
    status: "draft",
    includeInExport: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  } as TreeNode;
}

const text = (value: string): JSONContent => ({ type: "text", text: value });
const para = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });
const doc = (...content: JSONContent[]): JSONContent => ({ type: "doc", content });

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** The book as a zip, read with fflate. Entries keep their order in the file. */
const unpack = (bytes: Uint8Array) => unzipSync(bytes);

/**
 * No XML parser is installed, so this checks what matters for this file: legal characters, known entities, one root,
 * tags that nest and close, quoted attributes, void tags written as self-closing, and no "]]>" in text.
 */
function expectWellFormed(xml: string, label: string) {
  expect(xml, label).not.toMatch(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u);
  expect(xml, label).not.toMatch(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);)/);
  expect(xml, label).not.toContain("]]>");
  const tag = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[A-Za-z_][\w:.-]*="[^"<]*")*)\s*(\/?)>/y;
  const voids = new Set(["br", "img", "link", "hr"]);
  const stack: string[] = [];
  let roots = 0;
  let pos = 0;
  while (pos < xml.length) {
    if (xml[pos] !== "<") {
      const next = xml.indexOf("<", pos);
      pos = next < 0 ? xml.length : next;
      continue;
    }
    if (xml.startsWith("<?", pos)) {
      const end = xml.indexOf("?>", pos);
      expect(end, label).toBeGreaterThan(-1);
      pos = end + 2;
      continue;
    }
    tag.lastIndex = pos;
    const match = tag.exec(xml);
    expect(match, `${label}: bad markup at ${pos}`).not.toBeNull();
    const [whole, closing, name, , selfClosing] = match!;
    pos += whole.length;
    if (closing) {
      expect(stack.pop(), label).toBe(name);
    } else if (selfClosing) {
      if (!stack.length) roots += 1;
    } else {
      expect(voids.has(name), `${label}: ${name} must self-close`).toBe(false);
      if (!stack.length) roots += 1;
      stack.push(name);
    }
  }
  expect(stack, label).toEqual([]);
  expect(roots, label).toBe(1);
}

/** Every XHTML and XML file in the zip, after checking the zip itself. */
function expectValidPackage(files: Record<string, Uint8Array>) {
  const names = Object.keys(files);
  for (const name of names) {
    if (name.endsWith(".xhtml") || name.endsWith(".opf") || name.endsWith(".ncx") || name.endsWith(".xml")) {
      expectWellFormed(decode(files[name]), name);
    }
  }
  const opf = decode(files["OEBPS/package.opf"]);
  const manifest = [...opf.matchAll(/<item id="([^"]+)" href="([^"]+)"/g)].map((m) => ({ id: m[1], href: m[2] }));
  const ids = new Set(manifest.map((m) => m.id));
  expect(ids.size, "unique manifest ids").toBe(manifest.length);
  for (const item of manifest) {
    expect(files[`OEBPS/${item.href}`], `manifest item ${item.href} exists`).toBeDefined();
  }
  const listed = new Set(manifest.map((m) => `OEBPS/${m.href}`));
  const unlisted = names.filter((n) => !["mimetype", "META-INF/container.xml", "OEBPS/package.opf"].includes(n));
  expect(unlisted.filter((n) => !listed.has(n)), "every file is listed").toEqual([]);
  for (const ref of [...opf.matchAll(/<itemref idref="([^"]+)"/g)].map((m) => m[1])) {
    expect(ids.has(ref), `spine ${ref} is in the manifest`).toBe(true);
  }
  return { manifest, spine: [...opf.matchAll(/<itemref idref="([^"]+)"/g)].map((m) => m[1]) };
}

const titleOf = (files: Record<string, Uint8Array>, href: string) =>
  decode(files[`OEBPS/${href}`]).match(/<title>([^<]*)<\/title>/)?.[1];

async function webpImage(width = 8, height = 6) {
  const bytes = await sharp({ create: { width, height, channels: 3, background: "#336699" } })
    .webp()
    .toBuffer();
  return { bytes: new Uint8Array(bytes), width, height };
}

/** Walks the spine and returns each file's title, in reading order. */
function spineTitles(files: Record<string, Uint8Array>) {
  const { manifest, spine } = expectValidPackage(files);
  return spine.map((id) => titleOf(files, manifest.find((m) => m.id === id)!.href));
}

describe("toEpub", () => {
  let book: ReturnType<typeof buildBook>;
  const tree = [
    node("front", { section: "front", kind: "page", title: "Foreword" }),
    node("act", { kind: "part", title: "Act One", position: 0 }),
    node("c1", { parentId: "act", title: "The Start", position: 0 }),
    node("c2", { parentId: "act", title: "Middle", position: 1 }),
    node("c3", { title: "Loose", position: 1 }),
    node("back", { section: "back", kind: "page", title: "Notes" }),
  ];
  const contents = new Map<string, JSONContent>([
    ["front", doc(para(text("Thanks for reading.")))],
    ["c1", doc(para(text("First line.")), para(), { type: "sceneBreak" }, para(text("After the break."))) ],
    ["c2", doc(para(text("Middle text.")))],
    ["c3", doc(para(text("Loose chapter.")))],
    ["back", doc(para(text("Notes text.")))],
  ]);

  beforeAll(() => {
    book = buildBook(project, tree, contents, new Map());
  });

  it("puts mimetype first, stored, with no extra field", async () => {
    const bytes = await toEpub(book);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint16(8, true), "method 0 is stored").toBe(0);
    expect(view.getUint16(28, true), "no extra field").toBe(0);
    const nameLength = view.getUint16(26, true);
    expect(decode(bytes.subarray(30, 30 + nameLength))).toBe("mimetype");
    expect(decode(bytes.subarray(30 + nameLength, 30 + nameLength + 20))).toBe("application/epub+zip");
    expect(decode(unpack(bytes).mimetype)).toBe("application/epub+zip");
  });

  it("has the container, package, nav and NCX, and every file is listed", async () => {
    const files = unpack(await toEpub(book));
    expect(decode(files["META-INF/container.xml"])).toContain('full-path="OEBPS/package.opf"');
    const opf = decode(files["OEBPS/package.opf"]);
    expect(opf).toContain(`<dc:identifier id="book-id">urn:longhand:${project.id}</dc:identifier>`);
    expect(opf).toContain("<dc:title>The Book</dc:title>");
    expect(opf).toContain("<dc:language>en</dc:language>");
    expect(opf).toContain("<dc:creator>Ada</dc:creator>");
    expect(opf).toContain('<meta property="dcterms:modified">2026-12-02T10:00:00Z</meta>');
    expect(opf).toContain('properties="nav"');
    expect(opf).toContain('<spine toc="ncx">');
    expectValidPackage(files);
  });

  it("nests parts in the nav and the NCX, and lists only labelled entries", async () => {
    const files = unpack(await toEpub(book));
    const nav = decode(files["OEBPS/nav.xhtml"]);
    expect(nav).toContain('epub:type="toc"');
    const labels = [...nav.matchAll(/<a href="[^"]+">([^<]*)<\/a>/g)].map((m) => m[1]);
    expect(labels).toEqual([
      "Foreword",
      "Act One",
      "Chapter 1: The Start",
      "Chapter 2: Middle",
      "Chapter 3: Loose",
      "Notes",
    ]);
    expect(nav).toMatch(/<a href="[^"]+">Act One<\/a><ol>/);
    const ncx = decode(files["OEBPS/toc.ncx"]);
    expect([...ncx.matchAll(/<navLabel><text>([^<]*)<\/text>/g)].map((m) => m[1])).toEqual([
      "Foreword",
      "Act One",
      "Chapter 1: The Start",
      "Chapter 2: Middle",
      "Chapter 3: Loose",
      "Notes",
    ]);
    expect(ncx).toContain(`<meta name="dtb:uid" content="urn:longhand:${project.id}"/>`);
  });

  it("follows the PDF and Word order and numbering in the spine", async () => {
    const files = unpack(await toEpub(book));
    expect(spineTitles(files)).toEqual([
      "The Book",
      "Copyright",
      "Dedication",
      "Foreword",
      "Act One",
      "Chapter 1: The Start",
      "Chapter 2: Middle",
      "Chapter 3: Loose",
      "Notes",
    ]);
    const titles = spineTitles(files);
    expect(titles.indexOf("Foreword")).toBeLessThan(titles.indexOf("Act One"));
    expect(titles.indexOf("Act One")).toBeLessThan(titles.indexOf("Chapter 1: The Start"));
    expect(titles.indexOf("Chapter 3: Loose")).toBeLessThan(titles.indexOf("Notes"));
  });

  it("writes the scene break, the blank line and the text of each chapter", async () => {
    const files = unpack(await toEpub(book));
    const chapter = decode(files["OEBPS/p5.xhtml"]);
    expect(chapter).toContain("<h1><span class=\"label\">Chapter 1</span><span class=\"title\">The Start</span></h1>");
    expect(chapter).toContain('<p class="scene-break">* * *</p>');
    expect(chapter).toContain("<p>First line.</p>");
    expect(chapter).toContain("<p>After the break.</p>");
  });

  it("uses no pixel sizes and no fixed colours in the stylesheet", async () => {
    const css = decode(unpack(await toEpub(book))["OEBPS/styles.css"]);
    expect(css).not.toMatch(/\d\s*px\b/);
    expect(css).not.toMatch(/#[\da-fA-F]{3,6}\b/);
    expect(css).not.toMatch(/\bcolor\s*:/);
    expect(css).not.toMatch(/font-family\s*:/);
  });

  it("writes no remote resources", async () => {
    const files = unpack(await toEpub(book));
    for (const [name, bytes] of Object.entries(files)) {
      if (!name.endsWith(".xhtml")) continue;
      expect(decode(bytes), name).not.toMatch(/src="(?:https?:|\/\/)/);
    }
  });

  it("handles an empty book", async () => {
    const empty = buildBook({ ...project, frontMatter: {} }, [], new Map(), new Map());
    const files = unpack(await toEpub(empty));
    expect(spineTitles(files)).toEqual(["The Book"]);
    expect(decode(files["OEBPS/toc.ncx"])).toContain("<navMap><navPoint");
    expect(decode(files["OEBPS/nav.xhtml"])).toContain('<ol><li><a href="p0.xhtml">The Book</a></li></ol>');
    expect(Object.keys(files)).not.toContain("OEBPS/p1.xhtml");
  });

  it("escapes hostile titles, text and attributes and keeps the XML well formed", async () => {
    const hostile = "<script>alert(1)</script> & \"Q\" ]]> \u0001\u0007 \uD800 end";
    const hostileBook = buildBook(
      {
        ...project,
        title: hostile,
        subtitle: "</title><img src=\"http://evil.example/x.png\"/>",
        frontMatter: { author: "' onload='x", dedication: `</p><p onclick="x">hi` },
      },
      [node("c1", { title: hostile, position: 0 })],
      new Map([
        [
          "c1",
          doc(
            para(
              text("Text </p><script>x</script> \u0002 \uDC00"),
              { type: "text", text: "link", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] },
            ),
            para(
              { type: "text", text: "safe", marks: [{ type: "link", attrs: { href: "https://example.com/?a=1&b=2" } }] },
            ),
          ),
        ],
      ]),
      new Map(),
    );
    const files = unpack(await toEpub(hostileBook));
    expectValidPackage(files);
    const all = Object.entries(files)
      .filter(([name]) => name.endsWith(".xhtml") || name.endsWith(".opf") || name.endsWith(".ncx"))
      .map(([, bytes]) => decode(bytes))
      .join("\n");
    expect(all).not.toContain("<script");
    expect(all).not.toMatch(/<[^>]* onclick=/);
    expect(all).not.toContain("javascript:");
    expect(all).not.toMatch(/<img src="http/);
    expect(all).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
    expect(all).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;Q&quot; ]]&gt;");
    expect(all).toContain('<a href="https://example.com/?a=1&amp;b=2">safe</a>');
  });

  it("keeps a hostile asset id out of the file names", async () => {
    const hostileBook = buildBook(
      project,
      [node("c1", { position: 0 })],
      new Map([["c1", doc(para({ type: "image", attrs: { assetId: "../../evil", alt: "x" } }))]]),
      new Map(),
    );
    const files = unpack(await toEpub(hostileBook));
    expect(Object.keys(files).filter((n) => n.includes("evil"))).toEqual([]);
    expect(Object.keys(files).some((n) => n.startsWith("OEBPS/images/"))).toBe(false);
  });

  it("embeds WebP images as JPEG, with the right media type and no remote link", async () => {
    const image = await webpImage();
    const imageBook = buildBook(
      project,
      [node("c1", { position: 0 })],
      new Map([
        [
          "c1",
          doc(para({ type: "image", attrs: { assetId: "pic", alt: "A <b>cat</b>" } }), para(text("After."))),
        ],
      ]),
      new Map<string, BookImage>([["pic", image]]),
    );
    const files = unpack(await toEpub(imageBook));
    const { manifest } = expectValidPackage(files);
    const item = manifest.find((m) => m.href.endsWith(".jpg"));
    expect(item).toBeDefined();
    const opf = decode(files["OEBPS/package.opf"]);
    expect(opf).toContain(`media-type="image/jpeg"`);
    expect(opf).not.toContain("cover-image");
    const stored = files[`OEBPS/${item!.href}`];
    expect([...stored.slice(0, 2)]).toEqual([0xff, 0xd8]);
    const chapter = decode(files["OEBPS/p3.xhtml"]);
    expect(chapter).toContain(`<img src="${item!.href}" alt="A &lt;b&gt;cat&lt;/b&gt;"/>`);
  });

  it("drops an image it cannot identify, and writes no broken reference to it", async () => {
    const junk = { bytes: new TextEncoder().encode("<svg></svg>"), width: 4, height: 4 };
    const junkBook = buildBook(
      project,
      [node("c1", { position: 0 })],
      new Map([["c1", doc(para({ type: "image", attrs: { assetId: "svg", alt: "" } }))]]),
      new Map([["svg", junk]]),
    );
    const files = unpack(await toEpub(junkBook));
    expectValidPackage(files);
    expect(Object.keys(files).some((n) => n.startsWith("OEBPS/images/"))).toBe(false);
    expect(decode(files["OEBPS/p3.xhtml"])).not.toContain("<img");
  });

  it("uses the cover as the cover image, first in the spine", async () => {
    const cover = await webpImage(20, 30);
    const coverBook = buildBook(
      { ...project, coverAssetId: "cover" },
      [],
      new Map(),
      new Map<string, BookImage>([["cover", cover]]),
    );
    const files = unpack(await toEpub(coverBook));
    const { manifest, spine } = expectValidPackage(files);
    expect(manifest.find((m) => m.id === spine[0])!.href).toMatch(/^p0\.xhtml$/);
    const coverItem = manifest.find((m) => m.href.endsWith(".jpg"))!;
    expect(decode(files["OEBPS/package.opf"])).toContain(
      `<item id="${coverItem.id}" href="${coverItem.href}" media-type="image/jpeg" properties="cover-image"/>`,
    );
    expect(decode(files["OEBPS/p0.xhtml"])).toContain(`<img src="${coverItem.href}"`);
  });

  it("skips a cover asset that is not in the book's images", async () => {
    const coverBook = buildBook({ ...project, coverAssetId: "missing" }, [], new Map(), new Map());
    const files = unpack(await toEpub(coverBook));
    expectValidPackage(files);
    expect(decode(files["OEBPS/package.opf"])).not.toContain("cover-image");
  });

  it("gives the same identifier every time for the same book", async () => {
    const a = decode(unpack(await toEpub(book))["OEBPS/package.opf"]);
    const b = decode(unpack(await toEpub(book))["OEBPS/package.opf"]);
    expect(a).toBe(b);
  });
});
