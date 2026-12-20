import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { JSONContent } from "@tiptap/core";
import { chapterHeading, type Book, type BookChapter, type BookImage } from "./model";

/** A stretch of the book that starts on a new page. */
export interface BookSection {
  /** Anchor in the document, and the name of the PDF destination. */
  id: string;
  /** "matter" is the title page, dedication and so on: never listed in the contents, never numbered. */
  kind: "matter" | "front" | "part" | "chapter" | "back";
  label: string | null;
  title: string | null;
  /** Starts on a right-hand page. */
  recto: boolean;
}

export interface Layout {
  /** 1-based page each section starts on, for the contents. */
  pages: ReadonlyMap<string, number>;
  /** Sections with an empty page before them. Chrome ignores "break-before: right", so these are placed by hand. */
  blanks: ReadonlySet<string>;
}

/** What is printed around the text of one page. */
export interface Leaf {
  header: boolean;
  folio: boolean;
}

/** Text width and the tallest image, in points. Everything sits on a 15pt line grid, 35 lines to a page. */
const TEXT_WIDTH = 324;
const LINE = 15;
const IMAGE_HEIGHT = 420;

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Safe in text and in quoted attributes. */
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ESCAPES[c]);

/** The address to link to, or null when it is not a plain web or mail link. */
export function safeHref(href: unknown): string | null {
  if (typeof href !== "string" || !URL.canParse(href)) return null;
  const url = new URL(href);
  return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
}

type Entry = Omit<BookSection, "id" | "recto"> & { chapter: BookChapter | null };

/** Everything the contents page lists: front pages, parts, chapters and back pages in reading order. */
function entries(book: Book) {
  const entry = (kind: Entry["kind"], chapter: BookChapter): Entry => ({ kind, chapter, ...chapterHeading(chapter) });
  const named = (kind: Entry["kind"], title: string): Entry => ({ kind, chapter: null, label: null, title });
  const all = [
    ...book.front.map((c) => entry("front", c)),
    ...book.parts.flatMap((part) => [
      ...(part.title?.trim() ? [named("part", part.title.trim())] : []),
      ...part.chapters.map((c) => entry("chapter", c)),
    ]),
    ...(book.project.frontMatter.acknowledgements ? [named("back", "Acknowledgements")] : []),
    ...book.back.map((c) => entry("back", c)),
  ];
  const bodyStart = all.findIndex((s) => s.kind === "part" || s.kind === "chapter");
  return all.map((section, i) => ({
    ...section,
    id: `s${i}`,
    recto: section.kind === "part" || i === bodyStart || all[i - 1]?.kind === "part",
  }));
}

/** Every section in page order, starting after the half title on page 1. */
export function bookSections(book: Book): BookSection[] {
  const { copyright, dedication } = book.project.frontMatter;
  const matter = (id: string, recto: boolean) => ({ id, recto, kind: "matter" as const, label: null, title: null });
  const listed = entries(book);
  return [
    matter("title", true),
    ...(copyright ? [matter("copyright", false)] : []),
    ...(dedication ? [matter("dedication", true)] : []),
    ...(listed.length > 1 ? [matter("contents", true)] : []),
    ...listed.map(({ id, kind, label, title, recto }) => ({ id, kind, label, title, recto })),
  ];
}

/** Typed text with blank lines between paragraphs. */
const plainParagraphs = (text: string) =>
  text
    .split(/\n\s*\n/)
    .filter((p) => p.trim())
    .map((p) => `<p>${escapeHtml(p.trim()).replace(/\n/g, "<br>")}</p>`)
    .join("");

const SCENE_BREAK =
  '<div class="scene-break" role="separator"><svg width="60" height="6" viewBox="0 0 60 6" aria-hidden="true">' +
  '<path d="M0 3h22M38 3h22" stroke="#000" stroke-width=".5"/><path d="M30 0l3 3-3 3-3-3z"/></svg></div>';

const MARKS: Record<string, string> = { bold: "strong", italic: "em", underline: "u", strike: "s" };

function renderText(node: JSONContent) {
  return (node.marks ?? []).reduce((html, mark) => {
    if (mark.type === "link") {
      const href = safeHref(mark.attrs?.href);
      return href ? `<a href="${escapeHtml(href)}">${html}</a>` : html;
    }
    const tag = MARKS[mark.type];
    return tag ? `<${tag}>${html}</${tag}>` : html;
  }, escapeHtml(node.text ?? ""));
}

function renderImage(image: BookImage, alt: unknown) {
  const scale = Math.min(0.75, TEXT_WIDTH / image.width, IMAGE_HEIGHT / image.height);
  const [width, height] = [image.width * scale, image.height * scale];
  // Whole lines, so the text below stays level with the facing page.
  const box = Math.ceil(height / LINE) * LINE;
  const src = `data:image/webp;base64,${Buffer.from(image.bytes).toString("base64")}`;
  return (
    `<figure style="height:${box}pt"><img src="${src}" alt="${escapeHtml(typeof alt === "string" ? alt : "")}" ` +
    `style="width:${width.toFixed(2)}pt;height:${height.toFixed(2)}pt"></figure>`
  );
}

function renderNode(node: JSONContent, images: Book["images"]): string {
  const inner = () => (node.content ?? []).map((child) => renderNode(child, images)).join("");
  const align = ["center", "right"].includes(node.attrs?.textAlign) ? ` class="${node.attrs?.textAlign}"` : "";
  switch (node.type) {
    case "text":
      return renderText(node);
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
      return SCENE_BREAK;
    case "hardBreak":
      return "<br>";
    case "image": {
      const image = images.get(node.attrs?.assetId);
      return image ? renderImage(image, node.attrs?.alt) : "";
    }
    default:
      return inner();
  }
}

const isGap = (node: JSONContent) => node.type === "paragraph" && !node.content?.length;
const isBreak = (node: JSONContent) => node.type === "sceneBreak";

/** Scenes joined by scene breaks. Blank lines and breaks at either end, or doubled up, are dropped. */
function renderScenes(scenes: JSONContent[], images: Book["images"]) {
  const blocks: JSONContent[] = [];
  for (const node of scenes.flatMap((scene) => [{ type: "sceneBreak" }, ...(scene.content ?? [])])) {
    const last = blocks.at(-1);
    if (isGap(node) && (!last || isGap(last) || isBreak(last))) continue;
    if (isBreak(node)) {
      if (last && isGap(last)) blocks.pop();
      if (!blocks.length || isBreak(blocks[blocks.length - 1])) continue;
    }
    blocks.push(node);
  }
  while (blocks.length && (isGap(blocks[blocks.length - 1]) || isBreak(blocks[blocks.length - 1]))) blocks.pop();
  return blocks.map((node) => renderNode(node, images)).join("");
}

function renderHeading(level: number, label: string | null, title: string | null) {
  if (!label && !title) return "";
  const small = label && title ? `<span class="label">${escapeHtml(label)}</span> ` : "";
  return `<h${level}>${small}<span class="title">${escapeHtml(title || label || "")}</span></h${level}>`;
}

function renderContents(sections: BookSection[], pages: Layout["pages"]) {
  const rows = sections
    .filter((s) => s.label || s.title)
    .map(({ id, kind, label, title }) => {
      const link = (text: string) => `<a href="#${id}">${escapeHtml(text)}</a>`;
      if (kind === "part") return `<tr class="part"><td colspan="3">${link(title!)}</td></tr>`;
      const name = label && title ? `<td class="label">${link(label)}</td><td>${link(title)}</td>` : `<td colspan="2">${link(title || label!)}</td>`;
      return `<tr class="${kind}">${name}<td class="number">${link(String(pages.get(id) ?? ""))}</td></tr>`;
    });
  return `<h1>Contents</h1><table>${rows.join("")}</table>`;
}

const FONTS = join(process.cwd(), "node_modules/@fontsource-variable/literata/files");
const LATIN =
  "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const LATIN_EXT =
  "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";

let fontFaces: string | undefined;

function literata() {
  fontFaces ??= ["normal", "italic"]
    .flatMap((style) =>
      [["latin-ext", LATIN_EXT], ["latin", LATIN]].map(([subset, range]) => {
        const data = readFileSync(join(FONTS, `literata-${subset}-opsz-${style}.woff2`)).toString("base64");
        return `@font-face{font-family:Literata;font-style:${style};font-weight:200 900;src:url(data:font/woff2;base64,${data}) format("woff2");unicode-range:${range}}`;
      }),
    )
    .join("\n");
  return fontFaces;
}

const BASE_CSS = `
* { box-sizing: border-box; margin: 0; padding: 0; }
html { color-scheme: only light; }
body {
  color: #000; font: 10.5pt/15pt Literata, Georgia, serif; font-variant-numeric: proportional-nums;
  font-kerning: normal; overflow-wrap: break-word;
}
a { color: inherit; text-decoration: none; }
`;

const BOOK_CSS = `
@page { size: 6in 9in; margin: 63pt 46.8pt 60pt 61.2pt; }
@page :left { margin-left: 46.8pt; margin-right: 61.2pt; }
@page :right { margin-left: 61.2pt; margin-right: 46.8pt; }
body { orphans: 2; widows: 2; }

section + section { break-before: page; }
.blank { height: 15pt; }

/* Chrome counts a comma or full stop as a letter, so these limits are one higher than they look. */
.text p { text-align: justify; hyphens: auto; hyphenate-limit-chars: 7 3 4; }
.text p + p { text-indent: 16pt; }
.text p.gap { height: 15pt; }
.text p.gap + p { text-indent: 0; }
.text p.center { text-align: center; text-indent: 0; hyphens: manual; }
.text p.right { text-align: right; text-indent: 0; hyphens: manual; }

h1, h2, h3, h4, h5 { font-weight: 400; text-wrap: balance; break-after: avoid; break-inside: avoid; }
.text h3, .text h4, .text h5 { padding-top: 15pt; }
.text h3 { font-size: 14pt; padding-bottom: 15pt; }
.text h4 { font-size: 12pt; font-style: italic; }
.text h5 { font-size: 10.5pt; font-weight: 600; }
.text .center { text-align: center; }
.text .right { text-align: right; }

.text blockquote { margin: 7.5pt 20pt; }
.text ul, .text ol { margin: 7.5pt 0; padding-left: 20pt; }
.text li ul, .text li ol { margin: 0; }
.text ul { list-style: disc; }
.text li > p { text-indent: 0; }
.text figure { display: flex; align-items: center; justify-content: center; margin: 15pt 0; break-inside: avoid; }
.scene-break {
  height: 45pt; display: flex; align-items: center; justify-content: center;
  break-before: avoid; break-after: avoid; break-inside: avoid;
}

/* Headings start a third of the way down the sheet, counting the top margin. */
.opening { padding-top: 150pt; }
.opening > :is(h1, h2) { padding-bottom: 45pt; text-align: center; }
.opening .label { display: block; font-size: 10.5pt; line-height: 15pt; font-style: italic; padding-bottom: 15pt; }
.opening .title { display: block; font-size: 22pt; line-height: 30pt; }

.half-title, .title-page, .part-page { text-align: center; padding-top: 150pt; text-wrap: balance; }
.half-title { font-size: 16pt; line-height: 30pt; }
.title-page .name { font-size: 32pt; line-height: 45pt; }
.title-page .name.long { font-size: 20pt; line-height: 30pt; }
.title-page .subtitle { font-size: 14pt; line-height: 22.5pt; font-style: italic; padding-top: 15pt; }
.title-page .author { font-size: 14pt; line-height: 22.5pt; padding-top: 75pt; }
.part-page h1 { font-size: 26pt; line-height: 37.5pt; }
.copyright { min-height: 510pt; display: flex; flex-direction: column; justify-content: flex-end; font-size: 8.5pt; line-height: 12pt; }
.copyright p + p { padding-top: 6pt; }
.dedication { padding: 150pt 30pt 0; text-align: center; font-style: italic; text-wrap: balance; }
.dedication p + p { padding-top: 15pt; }

.contents h1 { font-size: 18pt; line-height: 30pt; text-align: center; padding: 45pt 0 30pt; }
.contents table { width: 100%; border-collapse: collapse; }
.contents tr { break-inside: avoid; }
.contents td { vertical-align: baseline; padding: 1.5pt 0; }
.contents .label { white-space: nowrap; font-style: italic; padding-right: 14pt; width: 1px; }
.contents .number { width: 40pt; text-align: right; }
.contents .part { break-after: avoid; }
.contents .chapter + .back td { padding-top: 15pt; }
.contents .part td { padding: 15pt 0 4.5pt; font-size: 12pt; }
`;

const page = (title: string, css: string, body: string) =>
  `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">` +
  // Nothing may load or run, even if a future change lets unsafe markup through.
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">` +
  `<title>${escapeHtml(title)}</title><style>${literata()}${BASE_CSS}${css}</style></head><body>${body}</body></html>`;

/** The whole book as one self-contained page for printing. The layout is known only after a first printing. */
export function bookHtml(book: Book, layout: Layout = { pages: new Map(), blanks: new Set() }): string {
  const { title, subtitle, frontMatter } = book.project;
  const listed = entries(book);
  const hasParts = listed.some((s) => s.kind === "part");

  const section = (id: string, className: string, html: string) =>
    (layout.blanks.has(id) ? '<section class="blank"></section>' : "") +
    `<section class="${className}" id="${id}">${html}</section>`;

  const content: Record<string, () => string> = {
    title: () =>
      section(
        "title",
        "title-page",
        `<p class="name${title.length > 60 ? " long" : ""}">${escapeHtml(title)}</p>` +
          (subtitle ? `<p class="subtitle">${escapeHtml(subtitle)}</p>` : "") +
          (frontMatter.author ? `<p class="author">${escapeHtml(frontMatter.author)}</p>` : ""),
      ),
    copyright: () => section("copyright", "copyright", plainParagraphs(frontMatter.copyright ?? "")),
    dedication: () => section("dedication", "dedication", plainParagraphs(frontMatter.dedication ?? "")),
    contents: () => section("contents", "contents", renderContents(listed, layout.pages)),
  };
  for (const { id, kind, chapter, label, title } of listed) {
    content[id] = () => {
      if (kind === "part") return section(id, "part-page", `<h1>${escapeHtml(title ?? "")}</h1>`);
      const text = chapter
        ? renderScenes(chapter.scenes, book.images)
        : plainParagraphs(frontMatter.acknowledgements ?? "");
      const heading = renderHeading(hasParts && kind === "chapter" ? 2 : 1, label, title);
      return section(id, "opening", `${heading}<div class="text">${text}</div>`);
    };
  }

  const sections = bookSections(book);
  // Chrome only names places in the PDF that something links to, so every section is linked once here.
  const links = sections.map((s) => `<a href="#${s.id}"></a>`).join("");
  return page(
    title,
    BOOK_CSS,
    `<section class="half-title">${escapeHtml(title)}${links}</section>` + sections.map((s) => content[s.id]()).join(""),
  );
}

const LEAF_CSS = `
@page { size: 6in 9in; margin: 0; }
div { position: relative; height: 648pt; overflow: hidden; break-after: page; text-align: center; }
div:last-child { break-after: auto; }
p { position: absolute; width: ${TEXT_WIDTH}pt; font-size: 9pt; line-height: 15pt; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
div:nth-child(odd) p { left: 61.2pt; }
div:nth-child(even) p { left: 46.8pt; }
.header { top: 34.5pt; font-style: italic; }
.folio { bottom: 30pt; }
`;

/**
 * Running heads and page numbers, one sheet per page of the book, laid over it afterwards.
 * CSS page margins cannot tell a chapter's first page or a blank page from the rest.
 */
export function leavesHtml(book: Book, leaves: Leaf[]): string {
  const { title, frontMatter } = book.project;
  const sheets = leaves.map(({ header, folio }, i) => {
    const text = i % 2 === 0 ? title : frontMatter.author || title;
    return (
      `<div>${header ? `<p class="header">${escapeHtml(text)}</p>` : ""}` + `${folio ? `<p class="folio">${i + 1}</p>` : ""}</div>`
    );
  });
  return page(title, LEAF_CSS, sheets.join(""));
}
