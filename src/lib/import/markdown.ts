import type { JSONContent } from "@tiptap/core";
import { type Block, hoverTitles, type Inline, inlineContent, isSafeLink, isSceneBreak, type Item, nestItems, paragraph, plural, type Reading, SCENE_BREAK, type Style, unsafeLinks } from "./blocks";

/** What was left out on the way. */
interface Found {
  pictures: number;
  links: number;
  titles: number;
}

const LINK = /\[([^[\]\n]{0,1000})\]\(\s*<?([^\s()<>]{0,2000}(?:\([^\s()<>]{0,500}\)[^\s()<>]{0,500})?)>?(\s+(?:"[^"\n]{0,500}"|'[^'\n]{0,500}'))?\s*\)/y;
const ADDRESS = /<((?:https?:\/\/|mailto:)[^\s<>]{1,2000})>/y;
const TAG = /<(\/?)(u|ins|b|strong|i|em|s|del|br)\s*\/?>/iy;
const SPECIAL = /[\\*_~`[!<\n]/g;
const WORD = /[\p{L}\p{N}]/u;
/** Deeper than this nobody reads, and nobody but a trick file writes. */
const MAX_LEVELS = 8;

const MARK: Record<string, keyof Omit<Style, "href">> = {
  "**": "bold", __: "bold", "*": "italic", _: "italic", "~~": "strike",
  b: "bold", strong: "bold", i: "italic", em: "italic", u: "underline", ins: "underline", s: "strike", del: "strike",
};

/** Emphasis, links and line breaks. What is not closed stays as the characters it was typed with. */
function inline(text: string, found: Found, base: Style = {}): Inline[] {
  const pieces: Inline[] = [];
  const open: { sign: string; at: number }[] = [];
  const add = (piece: string) => pieces.push({ text: piece, style: { ...base } });
  const close = (sign: string): boolean => {
    let at = open.length - 1;
    while (at >= 0 && open[at].sign !== sign) at--;
    if (at < 0) return false;
    const opener = pieces[open[at].at];
    if (opener !== "break") opener.text = "";
    for (const piece of pieces.slice(open[at].at)) if (piece !== "break") piece.style[MARK[sign]] = true;
    open.length = at;
    return true;
  };
  const begin = (sign: string, shown: string) => {
    open.push({ sign, at: pieces.length });
    if (open.length > 20) open.shift();
    add(shown);
  };
  const match = (pattern: RegExp, at: number) => {
    pattern.lastIndex = at;
    return pattern.exec(text);
  };

  let at = 0;
  while (at < text.length) {
    SPECIAL.lastIndex = at;
    const next = SPECIAL.exec(text)?.index ?? text.length;
    if (next > at) add(text.slice(at, next));
    at = next;
    const sign = text[at];
    if (sign === undefined) break;

    if (sign === "\n") {
      pieces.push("break");
      at++;
    } else if (sign === "\\" && /[!-/:-@[-`{-~]/.test(text[at + 1] ?? "")) {
      add(text[at + 1]);
      at += 2;
    } else if (sign === "`") {
      const ticks = /^`{1,10}/.exec(text.slice(at, at + 10))![0];
      const end = text.slice(at + ticks.length, at + 2_000).indexOf(ticks);
      add(end < 0 ? ticks : text.slice(at + ticks.length, at + ticks.length + end));
      at += end < 0 ? ticks.length : ticks.length * 2 + end;
    } else if (sign === "!" && match(LINK, at + 1)) {
      found.pictures++;
      at = LINK.lastIndex;
    } else if (sign === "[") {
      const link = match(LINK, at);
      const end = LINK.lastIndex;
      // A link with no words would vanish, so it stays as it was typed.
      if (link?.[1].trim()) {
        if (!isSafeLink(link[2])) found.links++;
        if (link[3]) found.titles++;
        pieces.push(...inline(link[1], found, { ...base, href: link[2] }));
        at = end;
      } else {
        add(sign);
        at++;
      }
    } else if (sign === "<") {
      const address = match(ADDRESS, at);
      const tag = address ? null : match(TAG, at);
      if (address) {
        pieces.push({ text: address[1].replace(/^mailto:/i, ""), style: { ...base, href: address[1] } });
        at = ADDRESS.lastIndex;
      } else if (tag) {
        const name = tag[2].toLowerCase();
        if (name === "br") pieces.push("break");
        else if (!tag[1]) begin(name, tag[0]);
        else if (!close(name)) add(tag[0]);
        at = TAG.lastIndex;
      } else {
        add(sign);
        at++;
      }
    } else if (sign === "*" || sign === "_" || sign === "~") {
      let length = 1;
      while (text[at + length] === sign) length++;
      const before = text[at - 1] ?? " ";
      const after = text[at + length] ?? " ";
      const closes = !/\s/.test(before) && (sign !== "_" || !WORD.test(after));
      const opens = !/\s/.test(after) && (sign !== "_" || !WORD.test(before));
      const signs = sign === "~" ? (length === 2 ? ["~~"] : []) : length === 1 ? [sign] : length === 2 ? [sign + sign] : length === 3 ? [sign, sign + sign] : [];
      if (signs.length === 0) add(sign.repeat(length));
      // The last one opened has to close first.
      if (signs.length === 2 && open.at(-1)?.sign === signs[1]) signs.reverse();
      for (const each of signs) {
        if (closes && close(each)) continue;
        if (opens) begin(each, each);
        else add(each);
      }
      at += length;
    } else {
      add(sign);
      at++;
    }
  }
  return pieces;
}

/** At most three digits, or a paragraph that opens with a year would lose it. */
const LIST = /^(\s*)(?:([-*+])|(\d{1,3})[.)])\s+(\S.*)$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;

/** The Markdown writers use: headings, emphasis, links, lists, quotes and scene breaks. The rest stays as plain text. */
export function readMarkdown(source: string): Reading {
  const found: Found = { pictures: 0, links: 0, titles: 0 };
  const notes: string[] = [];
  let text = source;

  const front = /^---\n([^]{0,20000}?)\n(?:---|\.\.\.)(?:\n|$)/.exec(text);
  let title: string | undefined;
  // Settings at the top, as some writing programs add them. A file may also simply open with a scene break.
  if (front && /^[\w-]+:/.test(front[1]) && !front[1].includes("\n\n")) {
    title = /^title:\s*(["']?)(.+?)\1\s*$/m.exec(front[1])?.[2];
    text = text.slice(front[0].length);
    notes.push("The settings at the top of the file were left out.");
  }
  const hidden = text.length;
  text = text.replace(/<!--[^]*?-->/g, "");
  if (text.length < hidden) notes.push("Hidden comments were left out.");

  const lines = text.split("\n");
  // Without a single blank line, each line is meant as a paragraph.
  const loose = !/\S[^\S\n]*\n[^\S\n]*\n[^\S\n]*\S/.test(text);
  const blocks = readBlocks(lines, loose, found, 0);
  if (title) blocks.unshift({ node: { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: title }] }, rank: 0 });
  if (found.pictures > 0) notes.push(`${plural(found.pictures, "picture")} ${found.pictures === 1 ? "was" : "were"} left out, with any description.`);
  notes.push(...[unsafeLinks(found.links), hoverTitles(found.titles)].filter((note) => typeof note === "string"));
  return { blocks, notes };
}

function readBlocks(lines: string[], loose: boolean, found: Found, depth: number): Block[] {
  const blocks: Block[] = [];
  const content = (text: string): JSONContent[] => inlineContent(inline(text, found));
  let run: string[] = [];
  let items: (Item & { indent: number })[] = [];
  let blank = false;

  const join = (parts: string[]) =>
    parts.map((line, i) => (i === parts.length - 1 ? line.trim() : / {2,}$|\\$/.test(line) ? `${line.replace(/\\$/, "").trim()}\n` : `${line.trim()} `)).join("");
  const endRun = () => {
    if (run.length > 0) {
      const made = content(join(run));
      if (made.length > 0) blocks.push({ node: paragraph(made) });
    }
    run = [];
  };
  const endItems = () => {
    blocks.push(...nestItems(items).map((node) => ({ node })));
    items = [];
  };
  const end = () => {
    endRun();
    endItems();
  };
  const heading = (rank: number, text: string) => {
    end();
    const made = content(text);
    if (made.length > 0) blocks.push({ node: { type: "heading", attrs: { level: Math.min(rank, 3) }, content: made }, rank });
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/^\t+/, (tabs) => "    ".repeat(tabs.length));
    if (!line.trim()) {
      endRun();
      blank = true;
      continue;
    }
    const afterBlank = blank;
    blank = false;

    const opening = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})(.*)$/.exec(line);
    if (opening) {
      end();
      const fence = opening[1];
      const closes = (text: string) => text.startsWith(fence) && text.replaceAll(fence[0], "") === "";
      if (opening[2].trim()) blocks.push({ node: paragraph([{ type: "text", text: opening[2].trim() }]) });
      for (i++; i < lines.length && !closes(lines[i].trim()); i++) {
        if (lines[i].trim()) blocks.push({ node: paragraph([{ type: "text", text: lines[i].trim() }]) });
      }
      continue;
    }

    const under = run.length === 1 && items.length === 0 ? /^ {0,3}(=+|-{2,})\s*$/.exec(line)?.[1] : undefined;
    // A line of dashes under a sentence is far more often a scene break than a heading.
    if (under && (under[0] === "=" || (run[0].length <= 80 && !/[.!?,;:"”'’…]\s*$/.test(run[0])))) {
      const text = run[0].trim();
      run = [];
      heading(under[0] === "=" ? 1 : 2, text);
      continue;
    }
    if (isSceneBreak(line)) {
      end();
      blocks.push({ node: SCENE_BREAK });
      continue;
    }
    const title = HEADING.exec(line);
    if (title) {
      heading(title[1].length, title[2]);
      continue;
    }

    if (/^ {0,3}>/.test(line)) {
      end();
      const quoted: string[] = [];
      for (; i < lines.length && (/^ {0,3}>/.test(lines[i]) || (lines[i].trim() && quoted.at(-1)?.trim() && !loose)); i++) {
        quoted.push(lines[i].replace(/^ {0,3}> ?/, ""));
      }
      i--;
      const inner = depth < MAX_LEVELS
        ? readBlocks(quoted, loose, found, depth + 1).map((block) => block.node)
        : [paragraph(content(join(quoted.filter((each) => each.trim()))))];
      if (inner.length > 0) blocks.push({ node: { type: "blockquote", content: inner } });
      continue;
    }

    const item = LIST.exec(line);
    // In the middle of a paragraph, "12. It was" is text. CommonMark asks for a 1 there too.
    if (item && (run.length === 0 || loose || item[2] || item[3] === "1")) {
      endRun();
      const indent = item[1].length;
      const ordered = item[3] !== undefined;
      let level = 0;
      for (let at = items.length - 1; at >= 0; at--) {
        if (indent >= items[at].indent + 2) {
          level = Math.min(items[at].level + 1, MAX_LEVELS);
          break;
        }
        if (indent >= items[at].indent) {
          level = items[at].level;
          break;
        }
      }
      const made = content(item[4]);
      const start = ordered ? Number(item[3]) : 1;
      const before = items.findLast((each) => each.level <= level);
      // Numbers that skip or run backwards start a list of their own, or they would be counted anew.
      const follows = before?.level === level && before.ordered && (start === before.start + 1 || start === before.start);
      items.push({ level, indent, ordered, start, key: !ordered ? item[2] : follows ? before.key : `number ${i}`, content: [paragraph(made)] });
      continue;
    }
    const last = items.at(-1);
    if (last && /^\s/.test(line) && line.search(/\S/) > last.indent) {
      const made = content(line.trim());
      const before = last.content[last.content.length - 1];
      if (!afterBlank && before.content) before.content.push({ type: "text", text: " " }, ...made);
      else if (made.length > 0) last.content.push(paragraph(made));
      continue;
    }
    if (last && (afterBlank || loose)) endItems();
    else if (last?.content.at(-1)?.content) {
      last.content.at(-1)!.content!.push({ type: "text", text: " " }, ...content(line.trim()));
      continue;
    }

    run.push(line);
    if (loose) endRun();
  }
  end();
  return blocks;
}
