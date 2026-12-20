import type { JSONContent } from "@tiptap/core";
import {
  AlignmentType,
  type FileChild,
  Document,
  ExternalHyperlink,
  Footer,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  TableOfContents,
  TextRun,
} from "docx";
import sharp from "sharp";
import { type Book, type BookChapter, type BookImage, chapterHeading, printBlocks } from "./model";

const FONT = "Georgia";
/** Half-points: 11.5pt. */
const BODY_SIZE = 23;
const TWIP = 1440;
const PAGE_WIDTH = 6 * TWIP;
const PAGE_HEIGHT = 9 * TWIP;
const MARGIN = 0.75 * TWIP;
const FIRST_LINE_INDENT = TWIP / 4;
const QUOTE_INDENT = TWIP / 2;
/** Text width in CSS pixels (96 to the inch): 6in less two 0.75in margins. */
const TEXT_WIDTH_PX = (6 - 1.5) * 96;
const SAFE_PROTOCOLS = ["http:", "https:", "mailto:"];
/** Hebrew, Arabic and their presentation forms. */
const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

const ALIGNMENT = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
  justify: AlignmentType.BOTH,
} as const;
const HEADING_FOR_LEVEL = {
  1: HeadingLevel.HEADING_2,
  2: HeadingLevel.HEADING_3,
  3: HeadingLevel.HEADING_4,
} as const;

interface PreparedImage {
  png: Uint8Array;
  width: number;
  height: number;
}

interface Flow {
  /** True right after a heading or scene break: the next paragraph is not indented. */
  afterBreak: boolean;
}

interface Context {
  images: Map<string, PreparedImage>;
  /** One numbering definition per ordered list, so that each starts at its own number. */
  numbering: { reference: string; levels: ReturnType<typeof indentLevels> }[];
}

interface Options {
  quoted?: boolean;
  /** Set on a list item's content. Only its first paragraph carries the number. */
  list?: { reference: string; level: number; marker: { pending: boolean } };
  /** The first block starts a new page, for a page with no title. */
  breakBefore?: boolean;
}

/** Manuscript as a Word file: Georgia 11.5pt, 6 by 9 inch pages, real styles and lists. */
export async function toDocx(book: Book): Promise<Uint8Array> {
  const { project, front, parts, back } = book;
  const fm = project.frontMatter;
  const ctx: Context = {
    images: await prepareImages(book.images),
    numbering: [{ reference: "bullets", levels: indentLevels(LevelFormat.BULLET, "\u2022", 1) }],
  };

  const children: FileChild[] = [];
  children.push(...titlePage(project.title, project.subtitle, fm.author));
  children.push(...plainPages(fm.copyright));
  children.push(...plainPages(fm.dedication));
  children.push(
    new Paragraph({ children: [new TextRun("Contents")], style: "PageTitle", pageBreakBefore: true }),
    new TableOfContents("Contents", { headingStyleRange: "1-1" }),
  );
  for (const chapter of front) children.push(...pageBlocks(chapter, ctx));
  for (const part of parts) {
    if (part.title) children.push(heading1([new TextRun(part.title)]));
    for (const chapter of part.chapters) children.push(...chapterBlocks(chapter, ctx));
  }
  children.push(...plainPages(fm.acknowledgements, "Acknowledgements"));
  for (const chapter of back) children.push(...pageBlocks(chapter, ctx));

  const doc = new Document({
    title: project.title,
    creator: fm.author ?? "",
    features: { updateFields: true },
    styles: {
      default: {
        document: {
          run: { font: FONT, size: BODY_SIZE },
          paragraph: { spacing: { line: 336, lineRule: LineRuleType.AUTO } },
        },
        heading1: headingStyle(28, { before: 0, after: 720 }, { alignment: AlignmentType.CENTER }),
        heading2: headingStyle(25, { before: 360, after: 160 }),
        heading3: headingStyle(BODY_SIZE, { before: 320, after: 120 }),
        heading4: headingStyle(BODY_SIZE, { before: 240, after: 120 }, { italics: true }),
      },
      paragraphStyles: [
        {
          id: "PageTitle",
          name: "Page Title",
          basedOn: "Normal",
          next: "Normal",
          quickFormat: true,
          run: { bold: true, size: 28 },
          paragraph: { alignment: AlignmentType.CENTER, spacing: { before: 0, after: 720 }, keepNext: true },
        },
      ],
    },
    numbering: { config: ctx.numbering },
    sections: [
      {
        properties: {
          titlePage: true,
          page: {
            size: { width: PAGE_WIDTH, height: PAGE_HEIGHT },
            margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN, header: 720, footer: 720, gutter: 0 },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: BODY_SIZE })],
              }),
            ],
          }),
          first: new Footer({ children: [new Paragraph({})] }),
        },
        children,
      },
    ],
  });
  return new Uint8Array(await Packer.toBuffer(doc));
}

async function prepareImages(images: Map<string, BookImage>): Promise<Map<string, PreparedImage>> {
  // Word cannot read webp, so every image is written as png.
  const prepared = new Map<string, PreparedImage>();
  await Promise.all(
    [...images].map(async ([id, image]) => {
      const png = await sharp(image.bytes).png().toBuffer();
      prepared.set(id, { png: new Uint8Array(png), width: image.width, height: image.height });
    }),
  );
  return prepared;
}

function headingStyle(
  size: number,
  spacing: { before: number; after: number },
  extra: { alignment?: (typeof AlignmentType)[keyof typeof AlignmentType]; italics?: boolean } = {},
) {
  return {
    run: { font: FONT, size, bold: true, italics: extra.italics, color: "000000" },
    paragraph: { spacing, keepNext: true, alignment: extra.alignment },
  };
}

/** Left indent of a list's text, in twips, for a level. Continuation paragraphs use it too. */
const listIndent = (level: number) => 360 * (level + 1);

function indentLevels(
  format: (typeof LevelFormat)[keyof typeof LevelFormat],
  text: string | ((level: number) => string),
  start = 1,
) {
  return [0, 1, 2].map((level) => ({
    level,
    format,
    text: typeof text === "function" ? text(level) : text,
    start: level === 0 ? start : 1,
    alignment: AlignmentType.LEFT,
    style: { paragraph: { indent: { left: listIndent(level), hanging: 360 } } },
  }));
}

function titlePage(title: string, subtitle: string, author: string | undefined): Paragraph[] {
  // A third of the way down a 9 inch page, from the top margin.
  const lines = [
    { text: title, size: 44, bold: true, before: 3240 - MARGIN },
    { text: subtitle, size: 26, italics: true, before: 240 },
    { text: author ?? "", size: 26, before: 480 },
  ];
  return lines
    .filter((line) => line.text.trim())
    .map(
      (line) =>
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: line.before },
          children: [new TextRun({ text: line.text, size: line.size, bold: line.bold, italics: line.italics })],
        }),
    );
}

/** Front or back matter given as plain text, one paragraph per line, on its own page. */
function plainPages(value: string | undefined, heading?: string): Paragraph[] {
  const lines = (value ?? "").split("\n").filter((line) => line.trim());
  if (lines.length === 0) return [];
  const title = heading
    ? [new Paragraph({ children: [new TextRun(heading)], style: "PageTitle", pageBreakBefore: true })]
    : [];
  return [
    ...title,
    ...lines.map(
      (line, i) =>
        new Paragraph({
          children: [new TextRun(line)],
          pageBreakBefore: !heading && i === 0,
          indent: { firstLine: 0 },
          widowControl: true,
        }),
    ),
  ];
}

function heading1(children: TextRun[]): Paragraph {
  return new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: true, children });
}

function pageBlocks(chapter: BookChapter, ctx: Context): Paragraph[] {
  const title = chapter.title.trim();
  const flow: Flow = { afterBreak: true };
  if (!title) return scenesOf(chapter, flow, ctx, true);
  const heading = new Paragraph({ children: [new TextRun(title)], style: "PageTitle", pageBreakBefore: true });
  return [heading, ...scenesOf(chapter, flow, ctx)];
}

/** A chapter opens on a new page with Heading 1: "Chapter 3" and, when there is one, the title below it. */
function chapterBlocks(chapter: BookChapter, ctx: Context): Paragraph[] {
  const { label, title } = chapterHeading(chapter);
  const flow: Flow = { afterBreak: true };
  const children: TextRun[] = [];
  if (label) children.push(new TextRun(label));
  if (title) children.push(new TextRun({ text: title, break: label ? 1 : undefined }));
  const heading = children.length > 0 ? [heading1(children)] : [];
  return [...heading, ...scenesOf(chapter, flow, ctx)];
}

function scenesOf(chapter: BookChapter, flow: Flow, ctx: Context, breakBefore = false): Paragraph[] {
  return blocks(printBlocks(chapter.scenes), flow, ctx, { breakBefore });
}

function sceneBreak(flow: Flow): Paragraph {
  flow.afterBreak = true;
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 240, after: 240 },
    children: [new TextRun("* * *")],
  });
}

function blocks(nodes: JSONContent[], flow: Flow, ctx: Context, options: Options): Paragraph[] {
  return nodes.flatMap((node, i): Paragraph[] => {
    const own: Options = { ...options, breakBefore: Boolean(options.breakBefore) && i === 0 };
    const pageBreakBefore = own.breakBefore || undefined;
    switch (node.type) {
      case "paragraph": {
        if (!node.content?.length) {
          // A blank line, which takes a line of its own.
          return [new Paragraph({ children: [], pageBreakBefore, indent: own.list ? { left: listIndent(own.list.level) } : undefined })];
        }
        const children = runs(node.content);
        if (children.length === 0) return [];
        const numbered = Boolean(own.list && !own.quoted && own.list.marker.pending);
        if (own.list && numbered) own.list.marker.pending = false;
        const indent = own.quoted
          ? { left: QUOTE_INDENT, right: QUOTE_INDENT }
          : own.list
            ? numbered ? undefined : { left: listIndent(own.list.level) }
            : flow.afterBreak ? undefined : { firstLine: FIRST_LINE_INDENT };
        if (!own.quoted && !own.list) flow.afterBreak = false;
        return [
          new Paragraph({
            children,
            alignment: alignment(node.attrs?.textAlign) ?? AlignmentType.BOTH,
            bidirectional: isRightToLeft(plainText(node.content)) || undefined,
            indent,
            numbering: numbered ? { reference: own.list!.reference, level: own.list!.level } : undefined,
            pageBreakBefore,
            widowControl: true,
          }),
        ];
      }
      case "heading": {
        const children = runs(node.content);
        if (children.length === 0) return [];
        const level = Math.min(Math.max(Number(node.attrs?.level) || 1, 1), 3) as 1 | 2 | 3;
        flow.afterBreak = true;
        return [
          new Paragraph({
            heading: HEADING_FOR_LEVEL[level],
            children,
            alignment: alignment(node.attrs?.textAlign),
            bidirectional: isRightToLeft(plainText(node.content)) || undefined,
            pageBreakBefore,
          }),
        ];
      }
      case "blockquote":
        return blocks(node.content ?? [], flow, ctx, { ...own, quoted: true });
      case "bulletList":
      case "orderedList": {
        const level = Math.min(own.list ? own.list.level + 1 : 0, 2);
        let reference = "bullets";
        if (node.type === "orderedList") {
          // Each ordered list gets its own definition, so that it starts at its own start value.
          reference = `numbers-${ctx.numbering.length}`;
          const start = Number.isInteger(node.attrs?.start) ? Number(node.attrs?.start) : 1;
          ctx.numbering.push({
            reference,
            levels: indentLevels(LevelFormat.DECIMAL, (l) => `%${l + 1}.`, start),
          });
        }
        return (node.content ?? []).flatMap((item) =>
          blocks(item.content ?? [], flow, ctx, { ...own, list: { reference, level, marker: { pending: true } } }),
        );
      }
      case "sceneBreak":
        return [sceneBreak(flow)];
      case "image": {
        const image = ctx.images.get(String(node.attrs?.assetId));
        if (!image) return [];
        const scale = Math.min(1, TEXT_WIDTH_PX / image.width);
        return [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 240, after: 240 },
            pageBreakBefore,
            children: [
              new ImageRun({
                type: "png",
                data: image.png,
                transformation: {
                  width: Math.round(image.width * scale),
                  height: Math.round(image.height * scale),
                },
              }),
            ],
          }),
        ];
      }
      default:
        return [];
    }
  });
}

function plainText(nodes: JSONContent[] = []): string {
  return nodes.map((node) => (node.type === "text" ? (node.text ?? "") : "")).join("");
}

/** True when most of the letters are Hebrew or Arabic, so the paragraph runs right to left. */
function isRightToLeft(text: string): boolean {
  const letters = [...text].filter((char) => /\p{L}/u.test(char));
  const rtl = letters.filter((char) => RIGHT_TO_LEFT.test(char)).length;
  return rtl > 0 && rtl * 2 > letters.length;
}

function alignment(value: unknown) {
  return typeof value === "string" && value in ALIGNMENT
    ? ALIGNMENT[value as keyof typeof ALIGNMENT]
    : undefined;
}

function runs(nodes: JSONContent[] = []): (TextRun | ExternalHyperlink)[] {
  return nodes.flatMap((node): (TextRun | ExternalHyperlink)[] => {
    if (node.type === "hardBreak") return [new TextRun({ text: "", break: 1 })];
    if (node.type !== "text" || !node.text) return [];
    const marks = new Set((node.marks ?? []).map((mark) => mark.type));
    const run = new TextRun({
      text: node.text,
      bold: marks.has("bold") || undefined,
      italics: marks.has("italic") || undefined,
      underline: marks.has("underline") ? {} : undefined,
      strike: marks.has("strike") || undefined,
    });
    const link = node.marks?.find((mark) => mark.type === "link")?.attrs?.href;
    return safeLink(link) ? [new ExternalHyperlink({ link, children: [run] })] : [run];
  });
}

function safeLink(href: unknown): href is string {
  if (typeof href !== "string") return false;
  try {
    return SAFE_PROTOCOLS.includes(new URL(href).protocol);
  } catch {
    return false;
  }
}
