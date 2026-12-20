import type { JSONContent } from "@tiptap/core";
import { type Book, type BookChapter, chapterHeading, printBlocks } from "./model";

const SCENE_BREAK = "* * *";

/** Plain text manuscript. Blocks are separated by a blank line. */
export function toTxt(book: Book): string {
  const { project, front, parts, back } = book;
  const fm = project.frontMatter;
  const blocks = [
    project.title,
    project.subtitle,
    fm.author,
    fm.copyright,
    fm.dedication,
    ...front.flatMap(chapterBlocks),
    ...parts.flatMap((part) => [part.title, ...part.chapters.flatMap(chapterBlocks)]),
    fm.acknowledgements,
    ...back.flatMap(chapterBlocks),
  ];
  return blocks
    .map((block) => block?.trim() ?? "")
    .filter(Boolean)
    .join("\n\n")
    .concat("\n");
}

function chapterBlocks(chapter: BookChapter): string[] {
  const { label, title } = chapterHeading(chapter);
  const heading = [label, title].filter(Boolean).join("\n");
  return [heading, renderBlocks(printBlocks(chapter.scenes))];
}

/** Blank paragraphs stay as empty strings, so they still take a line, as they do in the PDF. Images take no line. */
function renderBlocks(nodes: JSONContent[], separator = "\n\n"): string {
  return nodes
    .filter((node) => node.type !== "image")
    .map(renderBlock)
    .join(separator);
}

function renderBlock(node: JSONContent): string {
  switch (node.type) {
    case "paragraph":
    case "heading":
      return inline(node.content);
    case "blockquote":
      return renderBlocks(node.content ?? [])
        .split("\n")
        .map((line) => (line ? `    ${line}` : line))
        .join("\n");
    case "bulletList":
      return renderList(node, () => "- ");
    case "orderedList": {
      const start = Number(node.attrs?.start ?? 1);
      return renderList(node, (i) => `${start + i}. `);
    }
    case "sceneBreak":
      return SCENE_BREAK;
    default:
      // Images and unknown nodes print nothing.
      return "";
  }
}

function renderList(list: JSONContent, marker: (index: number) => string): string {
  return (list.content ?? [])
    .map((item, i) => {
      const prefix = marker(i);
      const [first, ...rest] = renderBlocks(item.content ?? [], "\n").split("\n");
      return [prefix + first, ...rest.map((line) => (line ? " ".repeat(prefix.length) + line : line))].join("\n");
    })
    .join("\n");
}

function inline(nodes: JSONContent[] = []): string {
  return nodes
    .map((node) => {
      if (node.type === "text") return node.text ?? "";
      if (node.type === "hardBreak") return "\n";
      return "";
    })
    .join("");
}
