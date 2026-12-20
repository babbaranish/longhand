import { getSchema, type JSONContent } from "@tiptap/core";
import { strToU8, Zip, ZipDeflate, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { manuscriptExtensions } from "@/lib/editor/extensions";
import { plainText, turns } from "@/lib/import/blocks";
import { findChapters } from "@/lib/import/chapters";
import { readDocx } from "@/lib/import/docx";
import { readManuscript } from "@/lib/import/read";
import { MAX_UNPACKED } from "@/lib/import/zip";
import type { Project, TreeNode } from "@/lib/types";
import { toDocx } from "@/server/export/docx";
import { buildBook } from "@/server/export/model";
import { FakeDOMParser } from "./fake-dom";
import { link, p, styled, t, wordFile } from "./word-file";

beforeAll(() => void vi.stubGlobal("DOMParser", FakeDOMParser));
afterAll(() => void vi.unstubAllGlobals());

const schema = getSchema(manuscriptExtensions());
const read = async (body: string, options?: Parameters<typeof wordFile>[1]) => {
  const reading = await readDocx(wordFile(body, options), turns());
  const content = reading.blocks.map((block) => block.node);
  schema.nodeFromJSON({ type: "doc", content }).check();
  return { ...reading, content };
};
const text = (value: string, ...marks: string[]) => ({ type: "text", text: value, ...(marks.length > 0 && { marks: marks.map((type) => ({ type })) }) });
const para = (...content: JSONContent[]) => ({ type: "paragraph", content });

describe("text", () => {
  it("joins the pieces Word cuts a sentence into and keeps emphasis", async () => {
    const { content } = await read(
      p(t("She ") + t("ran, ") + t("fast", "<w:b/>") + t("er", "<w:b/>") + t(" than ", '<w:b w:val="0"/><w:u w:val="none"/>') + t("him", '<w:i/><w:u w:val="single"/><w:strike/>') + t(".")),
    );
    expect(content).toEqual([para(text("She ran, "), text("faster", "bold"), text(" than "), text("him", "italic", "underline", "strike"), text("."))]);
  });

  it("takes emphasis from styles, and stands emphasis upright in slanted text", async () => {
    const { content } = await read(p(t("I must go ") + t("now", '<w:rStyle w:val="Emphasis"/>'), '<w:pStyle w:val="Thoughts"/>') + p(t("Go", '<w:rStyle w:val="Emphasis"/>')));
    expect(content).toEqual([para(text("I must go ", "italic"), text("now")), para(text("Go", "italic"))]);
  });

  it("keeps line breaks, tabs and special hyphens, and drops an indent made of spaces", async () => {
    const { content } = await read(p('<w:r><w:tab/><w:t>One</w:t><w:br/><w:t>two</w:t><w:tab/><w:t>co</w:t><w:noBreakHyphen/><w:t>op</w:t><w:br/></w:r>'));
    expect(content).toEqual([para(text("One"), { type: "hardBreak" }, text("two co\u2011op"))]);
  });

  it("accepts tracked insertions, ignores deletions and joins paragraphs whose end was deleted", async () => {
    const { content, notes } = await read(
      p(t("The ") + `<w:del w:id="1">${t("old").replaceAll("w:t", "w:delText")}</w:del><w:ins w:id="2">${t("new")}</w:ins>` + t(" house")) +
        p(t("First "), '<w:rPr><w:del w:id="3"/></w:rPr>') + p(t("second.")),
    );
    expect(content.map(plainText)).toEqual(["The new house", "First second."]);
    expect(notes).toEqual(["Text deleted with track changes was left out. Text added with it was kept."]);
  });

  it("makes links only of web and email addresses", async () => {
    const { content } = await read(
      ["rA", "rB", "rC"].map((id) => p(`<w:hyperlink r:id="${id}">${t("here", '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>`)).join(""),
      { links: link("rA", "https://example.com/?a=1&amp;b=2") + link("rB", "javascript:alert(1)") + link("rC", "file:///etc/passwd") },
    );
    expect(content[0].content![0].marks).toEqual([{ type: "link", attrs: { href: "https://example.com/?a=1&b=2" } }]);
    expect(JSON.stringify(content)).not.toMatch(/javascript|passwd/);
    expect(plainText(content[1])).toBe("here");
  });

  it("makes links of Word's field codes, under the same rule", async () => {
    const mark = (type: string) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
    const field = (codes: string[], shown: string) =>
      mark("begin") + codes.map((code) => `<w:r><w:instrText xml:space="preserve">${code}</w:instrText></w:r>`).join("") + mark("separate") + shown + mark("end");
    const simple = (code: string, shown: string) => `<w:fldSimple w:instr="${code.replaceAll('"', "&quot;")}">${t(shown)}</w:fldSimple>`;
    const hrefs = (node: JSONContent) => node.content!.map((piece) => [piece.text, piece.marks?.find((each) => each.type === "link")?.attrs?.href]);
    const { content, notes } = await read(
      p(t("See ") + field([" HYPER", 'LINK "https://exam', 'ple.com/?a=1&amp;b=2" \\l "part" ', '\\o "Hover" \\t "_blank" '], t("my ") + t("site", "<w:b/>")) + t(" now.")) +
        p(simple(' HYPERLINK "mailto:a@b.com" ', "mail") + t(" or ") + simple(" hyperlink https://b.com ", "bare")) +
        p(field([' HYPERLINK "javascript:alert(1)" '], t("bad")) + t(", ") + simple(' HYPERLINK \\l "bookmark" ', "inside") + t(", ") + simple(" PAGE ", "7")) +
        p(field([' HYPERLINK "https://c.com" '], t("page ") + field([" PAGEREF x "], t("9")) + t(" on"))) +
        // Deleted and hidden marks still end the link.
        p(mark("begin") + `<w:r><w:instrText>HYPERLINK "https://d.com"</w:instrText></w:r>` + mark("separate") + t("d") + `<w:del w:id="1">${mark("end")}</w:del>` + t(" after")),
    );
    expect(content.map(hrefs)).toEqual([
      [["See ", undefined], ["my ", "https://example.com/?a=1&b=2#part"], ["site", "https://example.com/?a=1&b=2#part"], [" now.", undefined]],
      [["mail", "mailto:a@b.com"], [" or ", undefined], ["bare", "https://b.com"]],
      [["bad, inside, 7", undefined]],
      [["page 9 on", "https://c.com"]],
      [["d", "https://d.com"], [" after", undefined]],
    ]);
    expect(notes).toEqual([
      "Text deleted with track changes was left out. Text added with it was kept.",
      "2 links that did not lead to a web or email address were kept as plain words.", "The hidden title of 1 link was left out.",
    ]);
  });

  it("keeps simple alignment only", async () => {
    const { content } = await read(["center", "right", "both", "left"].map((jc) => p(t("a"), `<w:jc w:val="${jc}"/>`)).join(""));
    expect(content.map((node) => node.attrs?.textAlign)).toEqual(["center", "right", undefined, undefined]);
  });
});

describe("blocks", () => {
  it("finds headings by style name, base style and outline level", async () => {
    const { blocks } = await read(
      styled("Titel", "Book") + styled("berschrift1", "One") + styled("ChapterHead", "Two") + styled("berschrift2", "Scene") + p(t("Three"), '<w:outlineLvl w:val="0"/>') + styled("RingA", "Ring"),
    );
    expect(blocks.map((block) => block.rank)).toEqual([0, 1, 1, 2, 1, undefined]);
    expect(blocks[1].node).toEqual({ type: "heading", attrs: { level: 1 }, content: [text("One")] });
  });

  it("nests lists and goes on counting after a paragraph in between", async () => {
    const item = (value: string, list: number, level = 0) => p(t(value), `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${list}"/></w:numPr>`);
    const { content } = await read(item("a", 1) + item("a1", 1, 1) + item("b", 1) + item("one", 2) + p(t("between")) + item("two", 2) + item("five", 3) + item("plain", 0));
    expect(content.map((node) => [node.type, node.attrs?.start])).toEqual([
      ["bulletList", undefined], ["orderedList", undefined], ["paragraph", undefined], ["orderedList", 2], ["orderedList", 5], ["paragraph", undefined],
    ]);
    expect(content[0].content![0].content![1]).toMatchObject({ type: "orderedList", content: [{ type: "listItem" }] });
  });

  it("finds quotes and scene breaks", async () => {
    const centred = '<w:jc w:val="center"/>';
    const { content } = await read(
      styled("Zitat", "q1") + p(t("q2"), '<w:ind w:left="720" w:right="720"/>') + p(t("***")) + p(t("#")) + p(t("~ o ~".replace("o", "*")), centred) +
        p("", '<w:pBdr><w:bottom w:val="single"/></w:pBdr>') + p('<w:r><w:pict><v:rect o:hr="t"/></w:pict></w:r>') + p('<w:r><w:sym w:font="Wingdings" w:char="F09A"/></w:r>', centred) + p(t("No. 5"), centred),
    );
    expect(content.map((node) => node.type)).toEqual(["blockquote", ...Array(6).fill("sceneBreak"), "paragraph"]);
    expect(content[0].content).toHaveLength(2);
  });

  it("keeps a rare blank line, and drops blank lines used as spacing", async () => {
    const rare = await read(p(t("a")) + p(t("b")) + p("") + p("") + p(t("c")) + Array.from({ length: 8 }, () => p(t("x"))).join(""));
    expect(rare.content.map(plainText).slice(0, 4)).toEqual(["a", "b", "", "c"]);
    const spaced = await read(p(t("a")) + p("") + p(t("b")) + p("") + p(t("c")));
    expect(spaced.content.map(plainText)).toEqual(["a", "b", "c"]);
  });

  it("says what was left out, and keeps the words of tables and text boxes", async () => {
    const { content, notes } = await read(
      p('<w:r><w:drawing><pic/></w:drawing></w:r><w:r><w:footnoteReference w:id="2"/></w:r><w:r><w:commentReference w:id="0"/></w:r>' + t("Words.") + t("secret", "<w:vanish/>")) +
        p(`<w:r><mc:AlternateContent><mc:Choice><w:drawing><w:txbxContent>${p(t("Boxed"))}</w:txbxContent></w:drawing></mc:Choice><mc:Fallback><w:pict><w:txbxContent>${p(t("Boxed"))}</w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent></w:r>`) +
        `<w:tbl><w:tr><w:tc>${p(t("Cell 1"))}</w:tc><w:tc>${p(t("Cell 2"))}</w:tc></w:tr></w:tbl>` + styled("Verzeichnis1", "One 5"),
    );
    expect(content.map(plainText)).toEqual(["Words.", "Boxed", "Cell 1", "Cell 2"]);
    expect(notes).toEqual([
      "1 picture was left out.", "1 footnote or endnote was left out.", "1 comment was left out.", "The table of contents was left out.", "Hidden text was left out.",
      "The text of 1 table was kept as plain paragraphs.", "The text of 1 text box was kept as plain paragraphs.",
    ]);
  });
});

describe("words in unusual places", () => {
  it("keeps every text box, emoji, ruby text and unknown wrappers", async () => {
    const box = (value: string) => `<w:txbxContent>${p(t(value))}</w:txbxContent>`;
    const { content, notes } = await read(
      p(t("A") + `<w:r><w:drawing><g>${box("Box 1")}<g>${box("Box 2")}</g></g></w:drawing></w:r>`, '<w:rPr><w:del w:id="1"/></w:rPr>') +
        p(t("B") + "<w:r><mc:AlternateContent><mc:Choice><x/></mc:Choice><mc:Fallback><w:t>\u{1F600}</w:t></mc:Fallback></mc:AlternateContent></w:r>") +
        p(`<w:r><w:ruby><w:rt>${t("small")}</w:rt><w:rubyBase>${t("Base")}</w:rubyBase></w:ruby><w:sym w:char="F0E0"/></w:r>`) +
        `<w:smartTag>${p(t("Wrapped"))}</w:smartTag>` + p(t("?!"), '<w:jc w:val="center"/>') + p(`<w:hyperlink r:id="rF">${t("file")}</w:hyperlink>`),
      { links: link("rF", "file:///a") },
    );
    expect(content.map(plainText)).toEqual(["Box 1", "Box 2", "AB\u{1F600}", "Base*", "Wrapped", "?!", "file"]);
    expect(notes).toEqual([
      "The small reading aids above words (ruby) were left out.", "1 character from a symbol font became *.",
      "1 link that did not lead to a web or email address was kept as plain words.", "The text of 2 text boxes was kept as plain paragraphs.",
    ]);
  });
});

describe("a round trip", () => {
  it("reads back a book this app exported", async () => {
    const node = (id: string, title: string, position: number) =>
      ({ id, projectId: "p", parentId: null, section: "body", kind: "chapter", title, description: "", position, wordCount: 0, updatedAt: "" }) as unknown as TreeNode;
    const one: JSONContent[] = [
      para(text("Plain "), text("bold", "bold"), text(" and "), text("slanted", "italic"), text(".")),
      { type: "sceneBreak" },
      { type: "blockquote", content: [para(text("Quoted."))] },
      { type: "bulletList", content: [{ type: "listItem", content: [para(text("a")), { type: "bulletList", content: [{ type: "listItem", content: [para(text("b"))] }] }] }] },
      { type: "orderedList", attrs: { start: 3 }, content: [{ type: "listItem", content: [para(text("c"))] }] },
      { type: "heading", attrs: { level: 2 }, content: [text("Inside")] },
    ];
    const book = buildBook(
      { title: "The Book", subtitle: "", frontMatter: { acknowledgements: "To Ana." }, type: "novel" } as unknown as Project,
      [node("a", "The door", 0), node("b", "", 1)],
      new Map([["a", { type: "doc", content: one }], ["b", { type: "doc", content: [para(text("End."))] }]]),
      new Map(),
    );
    const { blocks } = await readDocx(await toDocx(book), turns());
    const [opening, ...chapters] = findChapters(blocks).chapters;
    // The title page only: the word above the table of contents goes with the table.
    expect(opening.content.map(plainText)).toEqual(["The Book"]);
    expect(chapters.map((chapter) => chapter.title)).toEqual(["The door", "Chapter 2", "Acknowledgements"]);
    expect(chapters[2].content.map(plainText)).toEqual(["To Ana."]);
    const body = chapters[0].content;
    expect(body.slice(0, 5)).toEqual(one.slice(0, 5));
    expect(body[5]).toMatchObject({ type: "heading", content: [text("Inside")] });
  });
});

describe("bad files", () => {
  const file = (bytes: Uint8Array, name = "book.docx") => new File([bytes as Uint8Array<ArrayBuffer>], name);

  it("stops a zip bomb while it unpacks, even when the zip lies about the size", async () => {
    const bomb = wordFile("", { extra: { "word/styles.xml": new Uint8Array(MAX_UNPACKED + 1024) } });
    const view = new DataView(bomb.buffer);
    for (let at = 0; at < bomb.length - 46; at++) {
      if (view.getUint32(at, true) === 0x02014b50) view.setUint32(at + 24, 100, true);
    }
    expect(bomb.length).toBeLessThan(1_000_000);
    await expect(readManuscript(file(bomb))).rejects.toThrow("unpacks to far more than a book holds");
  });

  it("never unpacks pictures", async () => {
    const bytes = wordFile(p(t("Words.")), { extra: { "word/media/image1.bmp": new Uint8Array(MAX_UNPACKED + 1024) } });
    await expect(readManuscript(file(bytes))).resolves.toMatchObject({ found: { whole: { words: 1 } } });
  });

  it("refuses XML that is nested too deep or brings its own entities", async () => {
    await expect(readDocx(wordFile(`${"<w:sdt>".repeat(5_000)}${"</w:sdt>".repeat(5_000)}`), turns())).rejects.toThrow("damaged");
    const entities = { "word/styles.xml": strToU8('<!DOCTYPE x [<!ENTITY a "aaaa">]><w:styles>&a;</w:styles>') };
    await expect(readDocx(wordFile(p(t("a")), { extra: entities }), turns())).rejects.toThrow("damaged");
  });

  it("refuses broken files in plain words", async () => {
    const whole = wordFile(p(t("Hello")));
    for (const bytes of [whole.slice(0, whole.length - 40), strToU8("not a zip"), wordFile("<w:p><w:r>")]) {
      await expect(readManuscript(file(bytes))).rejects.toThrow("damaged");
    }
    await expect(readManuscript(file(zipSync({ "a.txt": strToU8("a") })))).rejects.toThrow("no Word document");
    await expect(readManuscript(file(wordFile(p(""))))).rejects.toThrow("no text");
    await expect(readManuscript(file(new Uint8Array()))).rejects.toThrow("empty");
  });

  it("reads zips written as a stream, as Google Docs makes them", async () => {
    const chunks: Uint8Array[] = [];
    const zip = new Zip((_, chunk) => void chunks.push(chunk));
    const add = (name: string, xml: string) => {
      const entry = new ZipDeflate(name);
      zip.add(entry);
      entry.push(strToU8(xml), true);
    };
    add("word/document.xml", `<w:document xmlns:w="w"><w:body>${p(t("Streamed."))}</w:body></w:document>`);
    zip.end();
    const { blocks } = await readDocx(new Uint8Array(await new Blob(chunks as Uint8Array<ArrayBuffer>[]).arrayBuffer()), turns());
    expect(plainText(blocks[0].node)).toBe("Streamed.");
  });

  it("stops when the writer cancels", async () => {
    await expect(readManuscript(file(wordFile(p(t("a")))), AbortSignal.abort())).rejects.toThrow(/abort/i);
  });
});
