import { type Block, inlineContent, isSceneBreak, paragraph, type Reading, SCENE_BREAK, UnreadableFile } from "./blocks";
import { isBareNumber, isChapterLine } from "./chapters";

/** UTF-8 or UTF-16 when the file says so or it fits, otherwise what old Windows programs wrote. */
export function decodeText(bytes: Uint8Array): string {
  const mark = bytes.length < 2 ? 0 : bytes[0] * 256 + bytes[1];
  let text: string;
  if (mark === 0xfffe || mark === 0xfeff) text = new TextDecoder(mark === 0xfffe ? "utf-16le" : "utf-16be").decode(bytes);
  else {
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder("windows-1252").decode(bytes);
    }
  }
  if (text.includes("\0")) throw new UnreadableFile("This file doesn't hold plain text. If it is a Word file, save it as .docx and choose that one.");
  return text.replace(/\r\n?|[\u2028\u2029\u0085\v]/g, "\n");
}

const oneLine = (lines: string[]) => lines.join(" ");

/** Plain text: a paragraph to a line, or lines of a fixed width with a blank line between paragraphs. */
export function readText(text: string): Reading {
  const groups: { lines: string[]; pageBreak: boolean }[] = [];
  let open: string[] | null = null;
  let pageBreak = false;
  for (const raw of text.split("\n")) {
    if (raw.includes("\f")) pageBreak = true;
    const line = raw.replaceAll("\f", "").trim();
    if (!line || raw.includes("\f")) open = null;
    if (!line) continue;
    if (!open) {
      open = [];
      groups.push({ lines: open, pageBreak });
      pageBreak = false;
    }
    open.push(line);
  }

  // Every line but a paragraph's last is about as long as the page was wide.
  const inner = groups.flatMap(({ lines }) => lines.slice(0, -1));
  const wrapped = groups.length > 1 && inner.length > 0 && inner.filter((line) => line.length >= 50 && line.length <= 100).length > inner.length * 0.6;

  const plain = (line: string) => paragraph(inlineContent([{ text: line, style: {} }]));
  const blocks: Block[] = [];
  for (const { lines, pageBreak } of groups) {
    const from = blocks.length;
    if (lines.length === 2 && isChapterLine(lines[0]) && lines[1].length <= 80) {
      // "Chapter 1" with the chapter's title right below it.
      blocks.push({ node: paragraph(inlineContent([{ text: lines[0], style: {} }, "break", { text: lines[1], style: {} }])) });
    } else {
      let run: string[] = [];
      const end = () => {
        if (run.length > 0) blocks.push(...(wrapped ? [oneLine(run)] : run).map((line) => ({ node: plain(line) })));
        run = [];
      };
      for (const [i, line] of lines.entries()) {
        if (isSceneBreak(line)) {
          end();
          blocks.push({ node: SCENE_BREAK });
        } else if (isChapterLine(line) || (i === 0 && isBareNumber(line))) {
          end();
          blocks.push({ node: plain(line) });
        } else run.push(line);
      }
      end();
    }
    if (pageBreak) blocks[from].pageBreak = true;
  }
  return { blocks, notes: [] };
}
