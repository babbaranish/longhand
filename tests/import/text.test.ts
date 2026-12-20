import { getSchema, type JSONContent } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { manuscriptExtensions } from "@/lib/editor/extensions";
import { plainText, type Reading } from "@/lib/import/blocks";
import { readMarkdown } from "@/lib/import/markdown";
import { fileKind, readManuscript } from "@/lib/import/read";
import { decodeText, readText } from "@/lib/import/text";
import { checkText } from "@/server/portable/text";

const schema = getSchema(manuscriptExtensions());
/** Checks every result against the editor's schema and against what the server accepts. */
function nodes({ blocks }: Reading): JSONContent[] {
  const content = blocks.map((block) => block.node);
  schema.nodeFromJSON({ type: "doc", content }).check();
  if (content.length > 0) checkText({ type: "doc", content }, () => undefined);
  return content;
}
const lines = (reading: Reading) => nodes(reading).map((node) => (node.type === "sceneBreak" ? "---" : plainText(node)));
const md = (source: string) => nodes(readMarkdown(source));
/** Text with its marks written out, for short expectations. */
const marked = (source: string) =>
  md(source).map((node) => (node.content ?? []).map(({ type, text, marks }) => (type === "hardBreak" ? "|" : `${(marks ?? []).map((mark) => mark.type[0]).join("")}(${text})`)).join(""));

describe("decodeText", () => {
  const utf16 = (text: string, big: boolean) => {
    const bytes = new Uint8Array(text.length * 2);
    const view = new DataView(bytes.buffer);
    [...text].forEach((char, i) => view.setUint16(i * 2, char.charCodeAt(0), !big));
    return bytes;
  };
  it("reads UTF-8 with and without a mark, UTF-16 with one, and Windows-1252", () => {
    const text = "“Zoë” – café";
    const utf8 = new TextEncoder().encode(text);
    expect(decodeText(utf8)).toBe(text);
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]))).toBe(text);
    expect(decodeText(utf16(`\uFEFF${text}`, false))).toBe(text);
    expect(decodeText(utf16(`\uFEFF${text}`, true))).toBe(text);
    expect(decodeText(new Uint8Array([0x93, 0x5a, 0x6f, 0xeb, 0x94, 0x20, 0x96, 0x20, 0x63, 0x61, 0x66, 0xe9]))).toBe(text);
  });
  it("knows every kind of line end, and refuses what is not text", () => {
    expect(decodeText(new TextEncoder().encode("a\r\nb\rc\u2028d"))).toBe("a\nb\nc\nd");
    expect(() => decodeText(new Uint8Array([80, 75, 3, 4, 0, 0]))).toThrow("doesn't hold plain text");
  });
});

describe("readText", () => {
  it("makes a paragraph of each line", () => {
    expect(lines(readText("One.\nTwo.\n\n\n\tThree.  \n* * *\nFour.\n#\nFive."))).toEqual(["One.", "Two.", "Three.", "---", "Four.", "---", "Five."]);
  });
  it("joins lines of a fixed width", () => {
    const long = "It was a bright cold day in April, and the clocks were striking";
    expect(lines(readText(`Chapter 1\n\n${long}\n${long}\nthirteen.\n\n${long}\nagain.`))).toEqual(["Chapter 1", `${long} ${long} thirteen.`, `${long} again.`]);
  });
  it("reads a title below a chapter number, and page breaks", () => {
    const { blocks } = readText("Chapter 1\nThe door\n\nText.\n\fMore.");
    expect(blocks.map((block) => [plainText(block.node), block.pageBreak])).toEqual([["Chapter 1\nThe door", undefined], ["Text.", undefined], ["More.", true]]);
  });
});

describe("readMarkdown", () => {
  it("reads emphasis, and leaves what is not closed", () => {
    expect(marked("a **b** _c_ ***d*** ~~e~~ <u>f</u> **g _h_**")).toEqual(["(a )b(b)( )i(c)( )bi(d)( )s(e)( )u(f)( )b(g )bi(h)"]);
    expect(marked("2 * 3 * 4, snake_case_name, *open, \\*not\\*, a~b, `*code*`")).toEqual(["(2 * 3 * 4, snake_case_name, *open, *not*, a~b, *code*)"]);
  });

  it("reads headings, breaks, quotes and lists", () => {
    const content = md("# One #\n\nTitle\n===\n\nRain\n---\n\nShe left.\n---\n\na  \nb\nc\n\n> q1\n> q2\n>\n> q3\n\n#\n\n- a\n  - b\n\n    more b\n- c\n\n3. x\n4. y");
    expect(content.map((node) => [node.type, node.attrs?.level ?? node.attrs?.start])).toEqual([
      ["heading", 1], ["heading", 1], ["heading", 2], ["paragraph", undefined], ["sceneBreak", undefined], ["paragraph", undefined],
      ["blockquote", undefined], ["sceneBreak", undefined], ["bulletList", undefined], ["orderedList", 3],
    ]);
    expect(plainText(content[5])).toBe("a\nb c");
    expect(content[6].content).toHaveLength(2);
    expect(content[8].content).toHaveLength(2);
    expect(plainText(content[8].content![0])).toBe("a\nb\nmore b");
  });

  it("keeps a sentence that starts with a year, and lines without blank lines between them", () => {
    expect(md("It was in\n1999. We left.").map(plainText)).toEqual(["It was in", "1999. We left."]);
    expect(md("First line\nsecond line.\n\nIt was in\n1999. We left.").map(plainText)).toEqual(["First line second line.", "It was in 1999. We left."]);
    expect(md("One.\nTwo.\nThree.").map(plainText)).toEqual(["One.", "Two.", "Three."]);
  });

  it("takes settings, pictures and hidden comments out, and says so", () => {
    const reading = readMarkdown('---\ntitle: "My Book"\ntags: x\n---\nText ![cat](cat.png) here.<!-- secret -->\n');
    expect(reading.blocks[0]).toMatchObject({ rank: 0, node: { content: [{ text: "My Book" }] } });
    expect(lines(reading)[1]).toBe("Text  here.");
    expect(reading.notes).toEqual(["The settings at the top of the file were left out.", "Hidden comments were left out.", "1 picture was left out, with any description."]);
    expect(md("---\n\nText.\n\n---\n\nMore.").map((node) => node.type)).toEqual(["sceneBreak", "paragraph", "sceneBreak", "paragraph"]);
  });

  it("links only to web and email addresses", () => {
    const all = md('[a](https://a.com/x_(y) "t") [b](javascript:alert(1)) [c](data:text/html,x) <https://d.com> [**e**](mailto:e@e.com) <script>alert(1)</script>');
    const links = all[0].content!.flatMap((node) => (node.marks ?? []).filter((mark) => mark.type === "link").map((mark) => mark.attrs!.href));
    expect(links).toEqual(["https://a.com/x_(y)", "https://d.com", "mailto:e@e.com"]);
    expect(plainText(all[0])).toBe("a b c https://d.com e <script>alert(1)</script>");
  });

  it("drops no words without saying so", () => {
    const reading = readMarkdown('[](https://a.com) [b](notes.md) [c](https://c.com "hover")\n\n```inline``` code stays\n\n```first words\nin block\n``` not the end\n```\nafter');
    expect(lines(reading)).toEqual(["[](https://a.com) b c", "inline code stays", "first words", "in block", "``` not the end", "after"]);
    expect(reading.notes).toEqual(["1 link that did not lead to a web or email address was kept as plain words.", "The hidden title of 1 link was left out."]);
    expect(md("5. a\n3. b\n4. c\n\nx\n\n1. a\n1. b").map((node) => [node.attrs?.start, node.content!.length])).toEqual([[5, 1], [3, 2], [undefined, 1], [undefined, 2]]);
  });

  it("takes tricky input quickly and within the schema", () => {
    const start = performance.now();
    for (const piece of ["> ", "- ", "*a ", "**a* ", "[", "[a](", "<u>", "`a", "_a_*", "![", "~~", "<!--", "\\", "  - a\n    "]) {
      const reading = readMarkdown(`x ${piece.repeat(20_000)}\n\n${piece.repeat(20_000)}`);
      nodes(reading);
    }
    md(Array.from({ length: 2_000 }, (_, i) => `${" ".repeat(i * 2)}- x`).join("\n"));
    expect(performance.now() - start).toBeLessThan(8_000);
  });
});

describe("readManuscript", () => {
  it("says how to turn other files into one it reads", () => {
    expect(["a.longhand", "a.DOCX", "my.book.md", "a.markdown", "a.txt"].map(fileKind)).toEqual(["longhand", "docx", "md", "md", "txt"]);
    for (const name of ["old.doc", "a.pages", "a.pdf", "a.odt", "noending"]) expect(() => fileKind(name)).toThrow(".docx");
  });
  it("names the book after its title or its file", async () => {
    await expect(readManuscript(new File(["# My Book\n\n## A\n\nx\n\n## B\n\ny"], "draft_3.md"))).resolves.toMatchObject({ title: "My Book", found: { by: "headings" } });
    await expect(readManuscript(new File(["Hello."], "my_draft 3.txt"))).resolves.toMatchObject({ title: "my draft 3", found: { by: null } });
    await expect(readManuscript(new File([" \n "], "a.txt"))).rejects.toThrow("no text");
  });
});
