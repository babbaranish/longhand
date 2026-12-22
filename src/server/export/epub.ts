import type { JSONContent } from "@tiptap/core";
import sharp from "sharp";
import { strToU8, zipSync, type Zippable } from "fflate";
import { escapeHtml, safeHref } from "./html";
import { type Book, type BookChapter, chapterHeading, printBlocks } from "./model";

/** An image in the file. The name is its place in the book, so no user text reaches a path. */
interface Media {
  id: string;
  href: string;
  type: string;
  bytes: Uint8Array;
}

/** One XHTML file: a title page, a front or back piece, a part, or a chapter. */
interface Page {
  href: string;
  title: string;
  body: string;
}

/** A line of the contents. Parts hold their chapters. */
interface Entry {
  label: string;
  href: string;
  children: Entry[];
}

interface Ctx {
  book: Book;
  media: Map<string, Media | null>;
}

const MARKS = new Map([
  ["bold", "strong"],
  ["italic", "em"],
  ["underline", "u"],
  ["strike", "s"],
]);

const CONTAINER =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>' +
  '<rootfile full-path="OEBPS/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>';

// Sizes are in em and percentages only, and no colours, so the reader's font and colours win.
const CSS = `body { margin: 0 5%; }
p { margin: 0; text-align: justify; hyphens: auto; }
p + p { text-indent: 1em; }
p.gap { margin: 1em 0; }
p.center { text-align: center; text-indent: 0; }
p.right { text-align: right; text-indent: 0; }
h1, h2, h3, h4, h5 { font-weight: normal; text-align: center; }
h1 { margin: 3em 0 2em; }
.label { display: block; font-style: italic; }
.cover, .title-page, .dedication { text-align: center; padding-top: 3em; }
.title-page p, .dedication p { text-align: center; text-indent: 0; }
.title-page .subtitle, .title-page .author { font-style: italic; }
.copyright { font-size: smaller; }
.copyright p { text-indent: 0; }
.scene-break { text-align: center; text-indent: 0; margin: 1.5em 0; }
figure { margin: 1em 0; text-align: center; }
img { max-width: 100%; height: auto; }
blockquote { margin: 1em 2em; }
ul, ol { margin: 1em 0; padding-left: 2em; }
`;

/** Text safe in XML 1.0: control characters and lone surrogates are dropped, then the markup characters are escaped. */
const xml = (text: string) => escapeHtml(text.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, ""));

/** Media type from the first bytes. The app stores WebP; the other EPUB core types are accepted too, anything else is dropped. */
function sniff(bytes: Uint8Array): { type: string; ext: string } | null {
  const at = (offset: number, text: string) => [...text].every((c, i) => bytes[offset + i] === c.charCodeAt(0));
  if (at(0, "\x89PNG")) return { type: "image/png", ext: "png" };
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return { type: "image/jpeg", ext: "jpg" };
  if (at(0, "GIF8")) return { type: "image/gif", ext: "gif" };
  if (at(0, "RIFF") && at(8, "WEBP")) return { type: "image/webp", ext: "webp" };
  return null;
}

function mediaFor(ctx: Ctx, assetId: string): Media | null {
  if (!ctx.media.has(assetId)) {
    const image = ctx.book.images.get(assetId);
    const kind = image ? sniff(image.bytes) : null;
    const id = `img${ctx.media.size + 1}`;
    ctx.media.set(
      assetId,
      image && kind ? { id, href: `images/${id}.${kind.ext}`, type: kind.type, bytes: image.bytes } : null,
    );
  }
  return ctx.media.get(assetId) ?? null;
}

function inline(node: JSONContent): string {
  return (node.marks ?? []).reduce((html, mark) => {
    if (mark.type === "link") {
      const href = safeHref(mark.attrs?.href);
      return href ? `<a href="${xml(href)}">${html}</a>` : html;
    }
    const tag = MARKS.get(mark.type);
    return tag ? `<${tag}>${html}</${tag}>` : html;
  }, xml(node.text ?? ""));
}

function render(node: JSONContent, ctx: Ctx): string {
  const inner = () => (node.content ?? []).map((child) => render(child, ctx)).join("");
  const align = ["center", "right"].includes(node.attrs?.textAlign) ? ` class="${node.attrs?.textAlign}"` : "";
  switch (node.type) {
    case "text":
      return inline(node);
    case "paragraph": {
      const html = inner();
      return html ? `<p${align}>${html}</p>` : '<p class="gap"></p>';
    }
    case "heading": {
      const level = [1, 2, 3].includes(node.attrs?.level) ? node.attrs?.level + 2 : 5;
      return `<h${level}${align}>${inner()}</h${level}>`;
    }
    case "bulletList":
      return `<ul>${inner()}</ul>`;
    case "orderedList": {
      const start = Number.isInteger(node.attrs?.start) ? ` start="${node.attrs?.start}"` : "";
      return `<ol${start}>${inner()}</ol>`;
    }
    case "listItem":
      return `<li>${inner()}</li>`;
    case "blockquote":
      return `<blockquote>${inner()}</blockquote>`;
    case "sceneBreak":
      return '<p class="scene-break">* * *</p>';
    case "hardBreak":
      return "<br/>";
    case "image": {
      const assetId = node.attrs?.assetId;
      const media = typeof assetId === "string" ? mediaFor(ctx, assetId) : null;
      const alt = typeof node.attrs?.alt === "string" ? node.attrs.alt : "";
      return media ? `<figure><img src="${media.href}" alt="${xml(alt)}"/></figure>` : "";
    }
    default:
      return inner();
  }
}

/** Typed text with blank lines between paragraphs, as the other formats print it. */
const plain = (text: string) =>
  text
    .split(/\n\s*\n/)
    .filter((p) => p.trim())
    .map((p) => `<p>${xml(p.trim()).replace(/\n/g, "<br/>")}</p>`)
    .join("");

/** Drops the entries with no label, such as pages with no heading. Their files stay in the book. */
const labelled = (entries: Entry[]): Entry[] =>
  entries.filter((e) => e.label).map((e) => ({ ...e, children: labelled(e.children) }));

const xhtml = (title: string, body: string) =>
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en">' +
  `<head><meta charset="utf-8"/><title>${xml(title)}</title><link rel="stylesheet" type="text/css" href="styles.css"/></head>` +
  `<body>${body}</body></html>`;

const navList = (entries: Entry[]): string =>
  `<ol>${entries
    .map((e) => `<li><a href="${e.href}">${xml(e.label)}</a>${e.children.length ? navList(e.children) : ""}</li>`)
    .join("")}</ol>`;

function navPoints(entries: Entry[], order = { n: 0 }): string {
  return entries
    .map((e) => {
      const n = ++order.n;
      return (
        `<navPoint id="np${n}" playOrder="${n}"><navLabel><text>${xml(e.label)}</text></navLabel>` +
        `<content src="${e.href}"/>${navPoints(e.children, order)}</navPoint>`
      );
    })
    .join("");
}

/** Kindle and older readers do not show WebP, which is how the app stores pictures. One at a time, to spare the memory. */
async function readable(images: Book["images"]): Promise<Book["images"]> {
  const made: Book["images"] = new Map();
  for (const [id, image] of images) {
    if (sniff(image.bytes)?.ext !== "webp") {
      made.set(id, image);
      continue;
    }
    const picture = sharp(image.bytes);
    const { hasAlpha } = await picture.metadata();
    made.set(id, { ...image, bytes: new Uint8Array(await (hasAlpha ? picture.png() : picture.jpeg({ quality: 90 })).toBuffer()) });
  }
  return made;
}

/** A valid EPUB 3 file with a NCX for older readers. The reader's own font and colours win (see CSS). */
export async function toEpub(book: Book): Promise<Uint8Array> {
  book = { ...book, images: await readable(book.images) };
  const { project, front, parts, back } = book;
  const fm = project.frontMatter;
  const ctx: Ctx = { book, media: new Map() };
  const pages: Page[] = [];
  // Pages are named by position, never by text, so a title cannot make a path.
  const page = (title: string, body: string) => {
    const href = `p${pages.length}.xhtml`;
    pages.push({ href, title, body });
    return href;
  };
  const leaf = (chapter: BookChapter): Entry => {
    const { label, title } = chapterHeading(chapter);
    const text = [label, title].filter(Boolean).join(": ");
    const heading = text
      ? `<h1>${label ? `<span class="label">${xml(label)}</span>` : ""}${title ? `<span class="title">${xml(title)}</span>` : ""}</h1>`
      : "";
    const scenes = printBlocks(chapter.scenes)
      .map((node) => render(node, ctx))
      .join("");
    return { label: text, href: page(text, heading + scenes), children: [] };
  };

  const cover = project.coverAssetId ? mediaFor(ctx, project.coverAssetId) : null;
  if (cover) page(project.title, `<div class="cover"><img src="${cover.href}" alt="${xml(project.title)}"/></div>`);
  const titleHref = page(
    project.title,
    `<div class="title-page"><h1>${xml(project.title)}</h1>` +
      (project.subtitle ? `<p class="subtitle">${xml(project.subtitle)}</p>` : "") +
      (fm.author ? `<p class="author">${xml(fm.author)}</p>` : "") +
      "</div>",
  );
  if (fm.copyright) page("Copyright", `<div class="copyright">${plain(fm.copyright)}</div>`);
  if (fm.dedication) page("Dedication", `<div class="dedication">${plain(fm.dedication)}</div>`);

  const contents: Entry[] = front.map(leaf);
  for (const part of parts) {
    const title = part.title?.trim();
    if (!title) {
      contents.push(...part.chapters.map(leaf));
      continue;
    }
    const href = page(title, `<h1>${xml(title)}</h1>`);
    contents.push({ label: title, href, children: part.chapters.map(leaf) });
  }
  if (fm.acknowledgements) {
    const href = page("Acknowledgements", `<h1>Acknowledgements</h1>${plain(fm.acknowledgements)}`);
    contents.push({ label: "Acknowledgements", href, children: [] });
  }
  contents.push(...back.map(leaf));

  const nav = labelled(contents);
  const media = [...ctx.media.values()].filter((m): m is Media => m !== null);
  const id = xml(`urn:longhand:${project.id}`);
  const modified = new Date(project.updatedAt).toISOString().replace(/\.\d+Z$/, "Z");

  const manifest = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    '<item id="css" href="styles.css" media-type="text/css"/>',
    ...media.map(
      (m) =>
        `<item id="${m.id}" href="${m.href}" media-type="${m.type}"${m === cover ? ' properties="cover-image"' : ""}/>`,
    ),
    ...pages.map((p, i) => `<item id="p${i}" href="${p.href}" media-type="application/xhtml+xml"/>`),
  ];
  const opf =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="en">' +
    '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">' +
    `<dc:identifier id="book-id">${id}</dc:identifier>` +
    `<dc:title>${xml(project.title)}</dc:title><dc:language>en</dc:language>` +
    (fm.author ? `<dc:creator>${xml(fm.author)}</dc:creator>` : "") +
    `<meta property="dcterms:modified">${modified}</meta></metadata>` +
    `<manifest>${manifest.join("")}</manifest>` +
    `<spine toc="ncx">${pages.map((_, i) => `<itemref idref="p${i}"/>`).join("")}</spine></package>`;
  // Both lists of contents need at least one entry, so a book without headings points at its title page.
  const entries = nav.length ? nav : [{ label: project.title, href: titleHref, children: [] }];
  const ncx =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">' +
    `<head><meta name="dtb:uid" content="${id}"/></head><docTitle><text>${xml(project.title)}</text></docTitle>` +
    `<navMap>${navPoints(entries)}</navMap></ncx>`;

  const files: Zippable = {
    // First, stored, with no extra field: readers look for this to recognise an EPUB.
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8(CONTAINER),
    "OEBPS/package.opf": strToU8(opf),
    "OEBPS/nav.xhtml": strToU8(xhtml(project.title, `<nav epub:type="toc" id="toc"><h1>Contents</h1>${navList(entries)}</nav>`)),
    "OEBPS/toc.ncx": strToU8(ncx),
    "OEBPS/styles.css": strToU8(CSS),
  };
  for (const p of pages) files[`OEBPS/${p.href}`] = strToU8(xhtml(p.title || project.title, p.body));
  for (const m of media) files[`OEBPS/${m.href}`] = m.bytes;
  return zipSync(files);
}
