import type { JSONContent } from "@tiptap/core";
import {
  type Block, hoverTitles, type Inline, inlineContent, isSafeLink, isSceneBreak, type Item, nestItems, paragraph, plainText, plural, type Reading, SCENE_BREAK,
  type Style, type Turn, UnreadableFile, unsafeLinks,
} from "./blocks";
import { openZip } from "./zip";

/** Word nests a table in a table now and then. Nothing it writes comes near this. */
const MAX_DEPTH = 200;
const SLICE = 200_000;

const damaged = () => new UnreadableFile("This Word file is damaged and can't be read. Open it in Word, save a new copy, and choose that one.");

function parseXml(xml: string): Element {
  // Word never writes one, and it is the only way for a small file to unfold into a huge one.
  if (/<!(?:DOCTYPE|ENTITY)/i.test(xml)) throw damaged();
  const parsed = new DOMParser().parseFromString(xml, "application/xml");
  if (parsed.getElementsByTagName("parsererror").length > 0) throw damaged();
  return parsed.documentElement;
}

/** Cuts the body between two of its blocks every so often, so that no single parse holds up the page. */
function* bodySlices(xml: string): Generator<Element> {
  const root = /<w:document\b[^>]*>/.exec(xml)?.[0];
  const body = /<w:body\b[^>]*>/.exec(xml);
  if (!root || !body) throw damaged();
  const parse = (from: number, to: number) => parseXml(`${root}<w:body>${xml.slice(from, to)}</w:body></w:document>`).childNodes[0] as Element;

  const tag = /<(?:!--[^]*?--|!\[CDATA\[[^]*?\]\]|\?[^]*?\?|(?:[^"'<>]|"[^"<]*"|'[^'<]*')*)>/g;
  let start = (tag.lastIndex = body.index + body[0].length);
  let depth = 0;
  for (let found = tag.exec(xml); found; found = tag.exec(xml)) {
    const kind = found[0][1];
    if (kind === "!" || kind === "?") continue;
    if (kind !== "/") {
      if (!found[0].endsWith("/>") && ++depth > MAX_DEPTH) throw damaged();
      continue;
    }
    if (--depth < 0) {
      yield parse(start, found.index);
      return;
    }
    if (depth === 0 && tag.lastIndex - start > SLICE) {
      yield parse(start, tag.lastIndex);
      start = tag.lastIndex;
    }
  }
  throw damaged();
}

const elements = (node: Element | undefined): Element[] => (node ? (Array.from(node.childNodes) as Element[]).filter((child) => child.nodeType === 1) : []);
const child = (node: Element | undefined, name: string) => elements(node).find((each) => each.nodeName === name);
const val = (node: Element | undefined) => node?.getAttribute("w:val") ?? undefined;
const num = (value: string | null | undefined) => (value && /^-?\d+$/.test(value) ? Number(value) : undefined);
const toggle = (node: Element | undefined) => node && !/^(?:0|false|off|none)$/.test(val(node) ?? "1");

interface RunLook extends Style {
  hidden?: boolean;
}
interface ParagraphLook {
  /** 0 is Heading 1 */
  outline?: number;
  list?: string;
  level?: number;
  align?: string;
  left?: number;
  right?: number;
}
interface Look {
  name: string;
  paragraph: ParagraphLook;
  run: RunLook;
}

/** Only what the element says, so that it can be laid over what a style says. */
const said = <T extends object>(look: T): T => Object.fromEntries(Object.entries(look).filter(([, value]) => value !== undefined)) as T;

function runLook(rPr: Element | undefined): RunLook {
  if (!rPr) return {};
  return said({
    bold: toggle(child(rPr, "w:b")),
    italic: toggle(child(rPr, "w:i")),
    underline: toggle(child(rPr, "w:u")),
    strike: toggle(child(rPr, "w:strike")) ?? toggle(child(rPr, "w:dstrike")),
    hidden: toggle(child(rPr, "w:vanish")),
  });
}

function paragraphLook(pPr: Element | undefined): ParagraphLook {
  if (!pPr) return {};
  const numbering = child(pPr, "w:numPr");
  const indent = child(pPr, "w:ind");
  return said({
    outline: num(val(child(pPr, "w:outlineLvl"))),
    list: val(child(numbering, "w:numId")),
    level: num(val(child(numbering, "w:ilvl"))),
    align: val(child(pPr, "w:jc")),
    left: num(indent?.getAttribute("w:left") ?? indent?.getAttribute("w:start")),
    right: num(indent?.getAttribute("w:right") ?? indent?.getAttribute("w:end")),
  });
}

function readStyles(xml: string | null): (id: string | undefined) => Look {
  const styles = new Map<string, Element>();
  for (const style of xml ? elements(parseXml(xml)) : []) {
    const id = style.nodeName === "w:style" && style.getAttribute("w:styleId");
    if (id) styles.set(id, style);
  }
  const looks = new Map<string, Look>();
  const look = (id: string | undefined, depth = 0): Look => {
    const known = looks.get(id ?? "");
    if (known) return known;
    const style = styles.get(id ?? "");
    // Styles that are based on each other in a ring end here.
    const base = style && depth < 20 ? look(val(child(style, "w:basedOn")), depth + 1) : { name: "", paragraph: {}, run: {} };
    const name = (val(child(style, "w:name")) ?? id ?? "").toLowerCase();
    // "Page Title" is what Longhand's own export calls the heading of a page before or after the chapters.
    const heading = name === "page title" ? 1 : num(/^heading ?([1-9])$/.exec(name)?.[1]);
    const made = {
      name,
      paragraph: { ...base.paragraph, ...(heading && { outline: heading - 1 }), ...paragraphLook(child(style, "w:pPr")) },
      run: { ...base.run, ...runLook(child(style, "w:rPr")) },
    };
    if (id && depth === 0) looks.set(id, made);
    return made;
  };
  return look;
}

/** The kind of marker and the first number of each list level, by the list's id. */
function readNumbering(xml: string | null) {
  const root = xml ? elements(parseXml(xml)) : [];
  const levelsOf = (node: Element | undefined) =>
    new Map(elements(node).filter((each) => each.nodeName === "w:lvl").map((level) => [num(level.getAttribute("w:ilvl")), level]));
  const shapes = new Map(root.filter((each) => each.nodeName === "w:abstractNum").map((each) => [each.getAttribute("w:abstractNumId"), levelsOf(each)]));
  const lists = new Map(root.filter((each) => each.nodeName === "w:num").map((each) => [each.getAttribute("w:numId"), each]));
  return (list: string, level: number) => {
    const own = lists.get(list);
    const shape = shapes.get(val(child(own, "w:abstractNumId")) ?? null)?.get(level);
    const override = elements(own).find((each) => each.nodeName === "w:lvlOverride" && num(each.getAttribute("w:ilvl")) === level);
    return {
      format: val(child(shape, "w:numFmt")) ?? "bullet",
      start: num(val(child(override, "w:startOverride"))) ?? num(val(child(shape, "w:start"))) ?? 1,
    };
  };
}

interface Links {
  /** Part names by the last word of the relationship's type, such as "styles". */
  parts: Map<string, string>;
  targets: Map<string, string>;
}

function readLinks(xml: string | null, folder: string): Links {
  const links: Links = { parts: new Map(), targets: new Map() };
  for (const link of xml ? elements(parseXml(xml)) : []) {
    const target = link.getAttribute("Target") ?? "";
    links.targets.set(link.getAttribute("Id") ?? "", target);
    const type = /\w+$/.exec(link.getAttribute("Type") ?? "")?.[0] ?? "";
    links.parts.set(type, target.startsWith("/") ? target.slice(1) : folder + target);
  }
  return links;
}

/** Where a HYPERLINK field leads: `HYPERLINK "https://a.com" \\l "part" \\o "Hover text"`. Null for any other field. */
function fieldLink(code: string): { target: string; anchor: string; title: string } | null {
  const [name, ...words] = code.match(/"[^"]*"|[^\s"]+/g) ?? [];
  if (name?.toUpperCase() !== "HYPERLINK") return null;
  const link = { target: "", anchor: "", title: "" };
  for (let i = 0; i < words.length; i++) {
    const word = words[i].toLowerCase();
    if (!/^\\[a-z]$/.test(word)) link.target ||= words[i].replaceAll('"', "").trim();
    else if (/[lot]/.test(word[1])) {
      const value = (words[++i] ?? "").replaceAll('"', "");
      if (word === "\\l") link.anchor = value;
      if (word === "\\o") link.title = value;
    }
  }
  return link;
}

type Flat = Block | { item: Item; pageBreak?: boolean } | { quote: JSONContent; pageBreak?: boolean } | { blank: true };

/** Puts list items into lists and quoted paragraphs into quotes. */
function assemble(flat: Flat[]): Block[] {
  const paragraphs = flat.filter((each) => "node" in each && each.node.type === "paragraph").length;
  const blanks = flat.filter((each) => "blank" in each).length;
  // A few blank lines are the writer's way to mark a pause. One after every paragraph is only spacing.
  const keepBlanks = blanks * 4 <= paragraphs;
  const blocks: Block[] = [];
  for (let at = 0; at < flat.length; at++) {
    const first = flat[at];
    if ("blank" in first) {
      const next = flat[at + 1];
      const between = blocks.at(-1)?.node.type === "paragraph" && next && "node" in next && next.node.type === "paragraph" && !next.pageBreak;
      if (keepBlanks && between) blocks.push({ node: paragraph([]) });
    } else if ("item" in first) {
      const items = [first.item];
      for (let next = flat[at + 1]; next && "item" in next; next = flat[at + 1]) {
        items.push(next.item);
        at++;
      }
      nestItems(items).forEach((node, i) => blocks.push({ node, pageBreak: i === 0 && first.pageBreak }));
    } else if ("quote" in first) {
      const content = [first.quote];
      for (let next = flat[at + 1]; next && "quote" in next; next = flat[at + 1]) {
        content.push(next.quote);
        at++;
      }
      blocks.push({ node: { type: "blockquote", content }, pageBreak: first.pageBreak });
    } else blocks.push(first);
  }
  return blocks;
}

/** Reads the text of a Word file: main text only, as it would look with every tracked change accepted. */
export async function readDocx(bytes: Uint8Array, turn: Turn): Promise<Reading> {
  const read = openZip(bytes, turn);
  const main = readLinks(await read("_rels/.rels"), "").parts.get("officeDocument") ?? "word/document.xml";
  const folder = main.slice(0, main.lastIndexOf("/") + 1);
  const links = readLinks(await read(`${folder}_rels/${main.slice(folder.length)}.rels`), folder);
  const xml = await read(main);
  if (xml === null) throw new UnreadableFile("There is no Word document in this file. Open it in Word, save it as a .docx file, and choose that one.");
  const styleOf = readStyles(await read(links.parts.get("styles") ?? `${folder}styles.xml`));
  const listLevel = readNumbering(await read(links.parts.get("numbering") ?? `${folder}numbering.xml`));

  const flat: Flat[] = [];
  const numbered = new Map<string, number>();
  const left = { pictures: 0, comments: 0, notes: 0, equations: 0, embedded: 0, deleted: 0, hidden: 0, tables: 0, boxes: 0, contents: 0, margins: 0, symbols: 0, readings: 0, links: 0, titles: 0 };
  let pageBreak = false;
  /** Fields that are open at this point: an instruction, then what it shows. One can stand inside another. */
  const fields: { code: string; href?: string }[] = [];
  /** Text of a paragraph whose end was deleted with track changes: it runs on into the next one. */
  let carried: Inline[] = [];

  /** The text of one paragraph, with what was found on the way. */
  interface Line {
    pieces: Inline[];
    look: RunLook;
    heading: boolean;
    breakAfter: boolean;
    rule: boolean;
    boxes: Element[];
    deleted: boolean;
  }

  /** The address to link to, if it is one a writer may link to. Counts what can't be kept. */
  function address(target: string, anchor: string | null, title: string | null): string | undefined {
    if (title) left.titles++;
    const href = target && anchor && !target.includes("#") ? `${target}#${anchor}` : target;
    if (isSafeLink(href)) return href;
    left.links++;
  }

  function fieldAddress(code: string): string | undefined {
    const link = fieldLink(code);
    return link ? address(link.target, link.anchor, link.title) : undefined;
  }

  /** Follows where a field begins and ends. Deleted and hidden text can hold such a mark too. */
  function followField(part: Element) {
    const open = fields.at(-1);
    if (part.nodeName === "w:instrText") {
      if (open) open.code += part.textContent ?? "";
    } else if (part.nodeName === "w:fldChar") {
      const type = part.getAttribute("w:fldCharType");
      if (type === "begin") fields.push({ code: "" });
      else if (type === "end") fields.pop();
      else if (open) open.href = fieldAddress(open.code);
    } else elements(part).forEach(followField);
  }

  function graphic(node: Element, line: Line) {
    // A group of shapes can hold several text boxes, and a picture next to them.
    let picture = false;
    const boxes = (from: Element): Element[] =>
      elements(from).flatMap((each) => {
        if (each.nodeName === "pic:pic" || each.nodeName === "v:imagedata") picture = true;
        return each.nodeName === "w:txbxContent" ? [each] : boxes(each);
      });
    const texts = boxes(node);
    if (texts.length > 0) {
      line.boxes.push(...texts);
      if (picture) left.pictures++;
    } else if (elements(node).some((each) => each.getAttribute("o:hr") === "t")) line.rule = true;
    else left.pictures++;
  }

  function run(node: Element, line: Line, href: string | undefined) {
    const rPr = child(node, "w:rPr");
    const named = rPr && val(child(rPr, "w:rStyle"));
    const byName = named ? styleOf(named).run : {};
    const { hidden, ...style }: RunLook = {
      ...line.look,
      ...byName,
      // Emphasis inside text that a style already slants stands upright, as in Word.
      ...(byName.italic !== undefined && { italic: byName.italic !== (line.look.italic ?? false) }),
      ...(byName.bold !== undefined && { bold: byName.bold !== (line.look.bold ?? false) }),
      ...runLook(rPr),
      href,
    };
    if (hidden) {
      left.hidden++;
      followField(node);
      return;
    }
    const add = (text: string) => line.pieces.push({ text, style: { ...style, href: fields.findLast((field) => field.href)?.href ?? href } });
    const read = (part: Element) => {
      switch (part.nodeName) {
        case "w:t": add((part.textContent ?? "").replace(/[\r\n]+/g, " ")); break;
        case "w:tab": case "w:ptab": add(" "); break;
        case "w:noBreakHyphen": add("\u2011"); break;
        case "w:instrText": case "w:fldChar": followField(part); break;
        case "w:cr": line.pieces.push("break"); break;
        case "w:br":
          if (part.getAttribute("w:type") !== "page") line.pieces.push("break");
          else if (inlineContent(line.pieces).length > 0) line.breakAfter = true;
          else pageBreak = true;
          break;
        // Ornaments from a symbol font: the number means nothing outside that font.
        case "w:sym":
          add("*");
          left.symbols++;
          break;
        case "w:ruby":
          left.readings++;
          for (const base of elements(part)) if (base.nodeName === "w:rubyBase") inline(base, line, href);
          break;
        case "w:footnoteReference": case "w:endnoteReference": left.notes++; break;
        case "w:commentReference": left.comments++; break;
        case "w:object": left.embedded++; break;
        case "w:drawing": case "w:pict": graphic(part, line); break;
        case "mc:AlternateContent": {
          // Drawings are in the first version. Emoji are plain text in the second only.
          const [choice, fallback] = [child(part, "mc:Choice"), child(part, "mc:Fallback")];
          const drawn = elements(choice).some((each) => each.nodeName === "w:drawing" || each.nodeName === "w:pict");
          elements(drawn ? choice : (fallback ?? choice)).forEach(read);
          break;
        }
      }
    };
    elements(node).forEach(read);
  }

  function inline(node: Element, line: Line, href?: string) {
    for (const part of elements(node)) {
      switch (part.nodeName) {
        case "w:r": run(part, line, href); break;
        case "w:del": case "w:moveFrom":
          line.deleted = true;
          left.deleted++;
          followField(part);
          break;
        case "w:hyperlink": {
          const target = links.targets.get(part.getAttribute("r:id") ?? "") ?? "";
          inline(part, line, address(target, part.getAttribute("w:anchor"), part.getAttribute("w:tooltip")));
          break;
        }
        case "w:fldSimple": inline(part, line, fieldAddress(part.getAttribute("w:instr") ?? "") ?? href); break;
        case "mc:AlternateContent": inline(child(part, "mc:Choice") ?? child(part, "mc:Fallback") ?? part, line, href); break;
        case "m:oMath": case "m:oMathPara": left.equations++; break;
        case "w:pPr": case "w:sdtPr": break;
        default: inline(part, line, href);
      }
    }
  }

  function block(node: Element, inTable: boolean) {
    const pPr = child(node, "w:pPr");
    const named = styleOf(val(child(pPr, "w:pStyle")));
    const look = { ...named.paragraph, ...paragraphLook(pPr) };
    if (/^toc (?:heading|\d)$/.test(named.name)) {
      left.contents = 1;
      return;
    }
    const isTitle = named.name === "title";
    const heading = isTitle || (look.outline !== undefined && look.outline < 9);
    // A heading is already heavy. Keep only the emphasis that was added to part of it.
    const line: Line = { pieces: carried, look: heading ? {} : named.run, heading, breakAfter: false, rule: false, boxes: [], deleted: false };
    carried = [];
    if (toggle(child(pPr, "w:pageBreakBefore"))) pageBreak = true;
    inline(node, line);

    const section = child(pPr, "w:sectPr");
    if (section) endSection(section);
    const breakAfter = line.breakAfter || (section !== undefined && val(child(section, "w:type")) !== "continuous");
    if (child(child(pPr, "w:rPr"), "w:del")) {
      if (breakAfter) pageBreak = true;
      readBoxes(line);
      carried = [...carried, ...line.pieces];
      return;
    }

    if (heading && line.pieces.every((piece) => piece === "break" || piece.style.bold || !piece.text.trim())) {
      line.pieces = line.pieces.map((piece) => (piece === "break" ? piece : { ...piece, style: { ...piece.style, bold: false } }));
    }
    const content = inlineContent(line.pieces);
    const centred = look.align === "center";
    const align = centred ? "center" : /^(?:right|end)$/.test(look.align ?? "") && !toggle(child(pPr, "w:bidi")) ? "right" : undefined;
    const text = paragraph(content, align);
    const words = plainText(text);
    const before = { pageBreak: pageBreak || undefined };
    const list = look.list && look.list !== "0" ? look.list : undefined;
    const level = Math.min(look.level ?? 0, 8);
    const marker = list ? listLevel(list, level) : undefined;

    let made: Flat | undefined;
    if (heading) {
      const rank = isTitle ? 0 : look.outline! + 1;
      // Word can number a heading by itself, so one with no text of its own still starts a chapter.
      if (content.length > 0 || (marker && marker.format !== "none")) {
        made = { node: { ...text, type: "heading", attrs: { ...text.attrs, level: Math.min(Math.max(rank, 1), 3) } }, rank, ...before };
      }
    } else if (line.rule || isSceneBreak(words, centred) || (content.length === 0 && child(child(pPr, "w:pBdr"), "w:bottom"))) {
      if (content.length > 0 && !isSceneBreak(words, centred)) flat.push({ node: text, ...before });
      made = { node: SCENE_BREAK, ...before };
    } else if (content.length === 0) {
      if (!pageBreak && !line.deleted && !inTable && line.boxes.length === 0) flat.push({ blank: true });
    } else if (marker && marker.format !== "none") {
      const seen = level === 0 ? (numbered.get(list!) ?? 0) : 0;
      if (level === 0) numbered.set(list!, seen + 1);
      const ordered = marker.format !== "bullet";
      made = { item: { level, ordered, start: marker.start + seen, key: `${list} ${ordered}`, content: [text] }, ...before };
    } else if (/quote$|^block text$/.test(named.name) || ((look.left ?? 0) >= 360 && (look.right ?? 0) >= 360)) {
      made = { quote: text, ...before };
    } else made = { node: text, ...before };

    if (made) {
      flat.push(made);
      pageBreak = false;
    }
    if (breakAfter) pageBreak = true;
    readBoxes(line);
  }

  function readBoxes(line: Line) {
    for (const box of line.boxes) {
      left.boxes++;
      blocks(box, true);
    }
  }

  function endSection(section: Element) {
    if (elements(section).some((each) => /^w:(?:header|footer)Reference$/.test(each.nodeName))) left.margins = 1;
  }

  function blocks(node: Element, inTable = false) {
    for (const part of elements(node)) {
      switch (part.nodeName) {
        case "w:p": block(part, inTable); break;
        case "w:tbl":
          if (!inTable) left.tables++;
          blocks(part, true);
          break;
        case "w:sdt":
          if (val(child(child(child(part, "w:sdtPr"), "w:docPartObj"), "w:docPartGallery")) === "Table of Contents") {
            left.contents = 1;
            // The word typed above the table goes with it.
            const above = flat.at(-1);
            if (above && "node" in above && /^(?:table of )?contents$/i.test(plainText(above.node).trim())) {
              flat.pop();
              pageBreak ||= Boolean(above.pageBreak);
            }
          } else blocks(part, inTable);
          break;
        case "w:del": case "w:moveFrom": left.deleted++; break;
        case "w:altChunk": left.embedded++; break;
        case "m:oMathPara": left.equations++; break;
        case "w:sectPr": endSection(part); break;
        case "mc:AlternateContent": blocks(child(part, "mc:Choice") ?? child(part, "mc:Fallback") ?? part, inTable); break;
        // Rows, cells, insertions and whatever else wraps paragraphs.
        default: blocks(part, inTable);
      }
    }
  }

  for (const slice of bodySlices(xml)) {
    blocks(slice);
    await turn();
  }
  const rest = inlineContent(carried);
  if (rest.length > 0) flat.push({ node: paragraph(rest) });

  const out = (count: number, one: string, many?: string) => count > 0 && `${plural(count, one, many)} ${count === 1 ? "was" : "were"} left out.`;
  const notes = [
    out(left.pictures, "picture"),
    out(left.notes, "footnote or endnote", "footnotes and endnotes"),
    out(left.comments, "comment"),
    out(left.equations, "equation"),
    out(left.embedded, "embedded object"),
    left.contents > 0 && "The table of contents was left out.",
    left.margins > 0 && "Page headers and footers were left out.",
    left.deleted > 0 && "Text deleted with track changes was left out. Text added with it was kept.",
    left.hidden > 0 && "Hidden text was left out.",
    left.readings > 0 && "The small reading aids above words (ruby) were left out.",
    left.symbols > 0 && `${plural(left.symbols, "character")} from a symbol font became *.`,
    unsafeLinks(left.links),
    hoverTitles(left.titles),
    left.tables > 0 && `The text of ${plural(left.tables, "table")} was kept as plain paragraphs.`,
    left.boxes > 0 && `The text of ${plural(left.boxes, "text box", "text boxes")} was kept as plain paragraphs.`,
  ].filter((note) => typeof note === "string");
  return { blocks: assemble(flat), notes };
}
