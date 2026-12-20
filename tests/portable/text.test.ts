import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import { YJS_FIELD } from "@/lib/types";
import { toJSON, toPlainText } from "@/server/manuscript/yjs";
import { BadFile, MAX_TOTAL_PIECES } from "@/server/portable/format";
import { checkText, readText, toState } from "@/server/portable/text";
import { parseJson } from "@/server/portable/json";
import { commentMark, commentOf, docOf, lists, longDoc, paragraph, quotes, storedState } from "./pack";

const IMAGE = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const all = () => true;
const same = (id: string) => id;

describe("a text on its way to a file and back", () => {
  it("is the same, with marks, alignment, lists, links, images and overlapping comments", () => {
    const comments = ["a", "b"].map((c) => ({
      id: IMAGE.replace(/^3/, c), text: `Note ${c}`, quote: "words", createdAt: "2026-12-01T10:00:00.000Z", resolvedAt: c === "b" ? "2026-12-02T10:00:00.000Z" : null,
    }));
    const [a, b] = comments.map(({ id }) => ({ type: "comment", attrs: { id } }));
    const content = docOf(
      { type: "heading", attrs: { level: 2, textAlign: "center" }, content: [{ type: "text", text: "Title" }] },
      {
        type: "paragraph",
        attrs: { textAlign: "justify" },
        content: [
          { type: "text", text: "one ", marks: [{ type: "bold" }, a] },
          { type: "text", text: "two ", marks: [{ type: "italic" }, { type: "underline" }, a, b] },
          { type: "hardBreak" },
          { type: "text", text: "three 👩‍🚀 é", marks: [{ type: "link", attrs: { href: "https://example.com/?a=1&b=2" } }, { type: "strike" }] },
        ],
      },
      { type: "sceneBreak" },
      { type: "image", attrs: { assetId: IMAGE, alt: "A map" } },
      { type: "orderedList", attrs: { start: 3, type: null }, content: [{ type: "listItem", content: [paragraph("item")] }] },
      { type: "blockquote", content: [paragraph("quoted")] },
      { type: "paragraph" },
    );
    const state = toState(checkText(content, same), comments);
    const file = JSON.parse(JSON.stringify(readText(state, all)));
    const again = toState(checkText(file.content, same), file.comments);
    expect(toJSON(again)).toEqual(toJSON(state));
    expect(readText(again, all)).toEqual(readText(state, all));
    expect(file.comments.map((one: { id: string }) => one.id).sort()).toEqual(comments.map((one) => one.id).sort());
    expect(file.comments).toEqual(expect.arrayContaining(comments));
    expect(file.content.content[1].content[1].marks.filter((mark: { type: string }) => mark.type === "comment")).toEqual([a, b]);
    expect(toPlainText(again)).toContain("one two \nthree 👩‍🚀 é");
  });

  it("keeps an unwritten chapter without even a blank paragraph", () => {
    const { content, comments } = readText(toState(null, []), all);
    expect(content).toEqual({ type: "doc", content: [] });
    expect(checkText(content, same)).toBeNull();
    expect(comments).toEqual([]);
  });

  it("mends what two windows can leave behind, without losing words", () => {
    const doc = new Y.Doc();
    const list = new Y.XmlElement("bulletList");
    const stray = new Y.XmlElement("bulletList");
    const inner = new Y.XmlElement("paragraph");
    const good = new Y.XmlElement("paragraph");
    const picture = new Y.XmlElement("image");
    inner.insert(0, [new Y.XmlText("stray words")]);
    stray.insert(0, [inner]);
    const linked = new Y.XmlText();
    good.insert(0, [linked]);
    picture.setAttribute("assetId", IMAGE);
    doc.getXmlFragment(YJS_FIELD).insert(0, [list, stray, good, picture]);
    linked.applyDelta([{ insert: "good", attributes: { link: { href: "javascript:alert(1)" }, bold: {} } }]);

    const { content } = readText(Y.encodeStateAsUpdate(doc), () => false);
    expect(content.content).toEqual([
      { type: "bulletList", content: [{ type: "listItem", content: [paragraph("stray words")] }] },
      { type: "paragraph", content: [{ type: "text", text: "good", marks: [{ type: "bold", attrs: {} }] }] },
      { type: "image" },
    ]);
    expect(checkText(content, same)?.textContent).toBe("stray wordsgood");
  });
});

/** Through a file and back: what is stored, as it is written to the file and then added again. */
function roundTrip(state: Uint8Array) {
  const bytes = Buffer.from(JSON.stringify(readText(state, all)));
  const file = parseJson(bytes, 200) as ReturnType<typeof readText>;
  return toState(checkText(file.content, same), file.comments);
}
const words = (state: Uint8Array) => toPlainText(state).split(/\s+/).join(" ");

describe("mending a stored text", () => {
  const item = (...content: unknown[]) => ({ type: "listItem", content });
  const list = (...content: unknown[]) => ({ type: "bulletList", content });
  const mended = (...content: unknown[]) => {
    const state = storedState(docOf(...content));
    expect(readText(roundTrip(state), all)).toEqual(readText(state, all));
    return readText(state, all).content.content;
  };
  const bold = paragraph("one fine item", [{ type: "bold", attrs: {} }]);
  const text = (words: string) => ({ type: "text", text: words });

  it("repairs only the damaged item of a list", () => {
    const nested = list(item(paragraph("nested")));
    expect(mended(list(item(bold), item(paragraph("second item")), item(nested)))).toEqual([
      list(item(bold), item(paragraph("second item")), item({ type: "paragraph" }, nested)),
    ]);
    expect(mended(list(item(bold), paragraph("stray")))).toEqual([list(item(bold), item(paragraph("stray")))]);
  });

  it("keeps the blocks of a damaged quote, list or paragraph apart", () => {
    expect(mended({ type: "blockquote", content: [bold, item(paragraph("two"), paragraph("three"))] })).toEqual([
      { type: "blockquote", content: [bold, paragraph("two"), paragraph("three")] },
    ]);
    expect(mended(list(item(bold), text("loose"), item(paragraph("last"))))).toEqual([bold, paragraph("loose"), paragraph("last")]);
    expect(mended({ type: "paragraph", content: [paragraph("inner"), text("outer"), paragraph("end")] })).toEqual([
      paragraph("inner"), paragraph("outer"), paragraph("end"),
    ]);
  });

  it("keeps blocks apart when nesting is flattened or a text is shortened", () => {
    const deep = list(item(paragraph("one")), item(paragraph("two"), { type: "blockquote", content: [paragraph("three"), paragraph("four")] }));
    const flat = roundTrip(storedState(docOf(quotes(90, deep))));
    expect(toPlainText(flat)).toBe("one\n\ntwo\n\nthree\n\nfour");
    let odd: unknown = docOf(paragraph("one"), paragraph("two")).content;
    for (let i = 0; i < 100; i++) odd = [{ type: "paragraph", content: odd }];
    expect(toPlainText(roundTrip(storedState({ type: "doc", content: odd }))).split(/\n+/)).toEqual(["one", "two"]);
    const long = storedState({ type: "doc", content: [...longDoc(130_000, () => paragraph("w")).content, deep] });
    expect(toPlainText(roundTrip(long))).toMatch(/w\none\ntwo\nthree\nfour$/);
  });
});

describe("the limits of a text", () => {
  it("refuses a pile of comments on one letter, and trims a stored one without losing a note", () => {
    const comments = Array.from({ length: 300 }, () => commentOf());
    const content = (count: number) => docOf(paragraph("x", [...comments.slice(0, count).map((one) => commentMark(one.id)), { type: "bold" }]));
    expect(checkText(content(99), same)?.textContent).toBe("x");
    expect(() => checkText(content(100), same)).toThrow(BadFile);

    const state = roundTrip(storedState(content(300), comments));
    const { content: after, comments: notes } = readText(state, all);
    expect(notes).toHaveLength(300);
    const marks = after.content![0].content![0].marks!;
    expect(marks).toHaveLength(100);
    expect(marks.some((mark) => mark.type === "bold")).toBe(true);
  });

  it("takes a chapter of 200,000 words, and refuses one of far too many pieces", () => {
    const line = (i: number) => ({
      type: "paragraph",
      content: [{ type: "text", text: "He said it " }, { type: "text", text: "twice", marks: [{ type: "italic" }] }, { type: "text", text: ` ${i}` }],
    });
    const chapter = storedState(longDoc(40_000, line));
    expect(toPlainText(chapter).split(/\s+/)).toHaveLength(200_000);
    expect(toJSON(roundTrip(chapter))).toEqual(toJSON(chapter));
    expect(() => checkText(longDoc(250_001, () => ({ type: "paragraph" })), same)).toThrow(BadFile);
  });

  it("counts the pieces of all texts in a file together", () => {
    const total = { pieces: MAX_TOTAL_PIECES - 4 };
    checkText(docOf(paragraph("x")), same, total);
    expect(() => checkText(docOf(paragraph("x")), same, total)).toThrow(BadFile);
  });

  it("shortens a stored text of too many pieces without losing words", () => {
    const state = storedState(longDoc(130_000, (i) => paragraph(`w${i}`)));
    expect(words(roundTrip(state))).toBe(words(state));
  });

  it("refuses small JSON that would build millions of things, and takes the densest text that is allowed", () => {
    const many = (count: number, one: string) => Buffer.from(`[${`${one},`.repeat(count)}${one}]`);
    expect(() => parseJson(many(1_300_000, "{}"), 50)).toThrow(BadFile);
    expect(() => parseJson(many(2_600_000, "0"), 50)).toThrow(BadFile);
    const heading = { type: "heading", attrs: { level: 1, textAlign: "center" }, content: [{ type: "text", text: "x", marks: [commentMark(IMAGE)] }] };
    expect(() => parseJson(many(83_000, JSON.stringify(heading)), 200)).not.toThrow();
  });

  it.each([
    ["quotes", quotes, 90],
    ["lists", lists, 45],
  ])("keeps nested %s up to the limit, and flattens deeper ones with every word and comment", (_name, nest, limit) => {
    const note = commentOf();
    const inner = paragraph("deepest", [commentMark(note.id)]);
    const fits = storedState(docOf(nest(limit, inner)), [note]);
    expect(toJSON(roundTrip(fits))).toEqual(toJSON(fits));
    expect(() => checkText(docOf(nest(limit + 1, inner)), same)).toThrow(BadFile);

    for (const levels of [limit + 1, limit + 30, limit * 3]) {
      const deep = storedState(docOf(paragraph("before"), nest(levels, inner), paragraph("after")), [note]);
      const after = roundTrip(deep);
      expect(words(after)).toBe(words(deep));
      expect(readText(after, all).comments).toEqual([note]);
      expect(JSON.stringify(toJSON(after))).toContain(note.id);
    }
  });
});
