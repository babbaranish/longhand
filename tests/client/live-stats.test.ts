import { redo, undo } from "@tiptap/y-tiptap";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { ApiError } from "@/lib/api";
import { plainText } from "@/lib/manuscript/plain-text";
import { Sessions } from "@/lib/manuscript/session";
import { countBlock, TextCounter } from "@/lib/manuscript/text-counter";
import { YJS_FIELD } from "@/lib/types";
import { countWords, localDay } from "@/lib/words";
import { toPlainText } from "@/server/manuscript/yjs";
import { openLive, settle } from "../editor/live";
import { FakeProfile } from "./fake-browser";
import { addParagraph, FakeServer, gate, removeParagraph, typeIn } from "./fake-server";

const element = (name: string, ...children: (Y.XmlElement | Y.XmlText)[]) => {
  const made = new Y.XmlElement(name);
  made.insert(0, children);
  return made;
};
const paragraph = (text: string) => element("paragraph", new Y.XmlText(text));

/** Repeatable, so that a failure can be looked at again. */
function dice(seed: number) {
  const next = () => {
    seed = (seed * 1_664_525 + 1_013_904_223) % 2 ** 32;
    return seed / 2 ** 32;
  };
  return { below: (n: number) => Math.floor(next() * n), pick: <T>(from: readonly T[]) => from[Math.floor(next() * from.length)] };
}

const WORDS = ["one", " ", "don't ", "well-", "known. ", "café ", "हिन्दी ", "😀", "nu\0ll ", "'", "3.14 ", "\u0301", "  ", "a\nb "];

function expectFullCount(doc: Y.Doc, counter: TextCounter) {
  const server = toPlainText(Y.encodeStateAsUpdate(doc));
  expect(plainText(doc)).toBe(server);
  expect(counter.stats.words).toBe(countWords(server));
  expect(counter.stats).toEqual(countBlock(doc.getXmlFragment(YJS_FIELD)));
}

describe("TextCounter", () => {
  it("counts characters with spaces and only blocks that hold text", () => {
    const doc = new Y.Doc();
    const line = element("paragraph", new Y.XmlText("Hi 😀"), element("hardBreak"), new Y.XmlText("there"));
    const picture = element("paragraph");
    const held = new Y.XmlText();
    held.insertEmbed(0, { image: "x" });
    picture.insert(0, [held]);
    doc.getXmlFragment(YJS_FIELD).insert(0, [
      element("heading", new Y.XmlText("One")), line, paragraph(""), paragraph("  "), element("sceneBreak"), picture,
      element("blockquote", paragraph("said"), paragraph("again")),
    ]);
    const counter = new TextCounter(doc);
    expect(counter.stats).toEqual({ words: 5, characters: 3 + 4 + 5 + 2 + 4 + 5, paragraphs: 4 });
    const { stats } = counter;
    line.setAttribute("align", "center");
    expect(counter.stats).toBe(stats);
  });

  it.each([1, 2, 3, 4, 5, 6])("gives the same as a full count after every change (%i)", (seed) => {
    const { below, pick } = dice(seed);
    const doc = new Y.Doc();
    const other = new Y.Doc();
    const history = new Y.UndoManager(doc.getXmlFragment(YJS_FIELD), { captureTimeout: 0 });
    const counter = new TextCounter(doc);
    const words = () => Array.from({ length: below(6) }, () => pick(WORDS)).join("");
    const block = (): Y.XmlElement => {
      const kind = below(7);
      if (kind === 0) return element("sceneBreak");
      if (kind === 1) return element("bulletList", ...Array.from({ length: 1 + below(3) }, () => element("listItem", paragraph(words()))));
      if (kind === 2) return element("blockquote", paragraph(words()), paragraph(words()));
      if (kind === 3) return element("image");
      if (kind === 4) return element("paragraph", new Y.XmlText(words()), element("hardBreak"), new Y.XmlText(words()));
      if (kind === 5) return element("paragraph");
      return paragraph(words());
    };
    const texts = (parent: Y.XmlFragment | Y.XmlElement): Y.XmlText[] =>
      parent.toArray().flatMap((child) => (child instanceof Y.XmlText ? [child] : child instanceof Y.XmlElement ? texts(child) : []));
    const edit = (target: Y.Doc) => {
      const fragment = target.getXmlFragment(YJS_FIELD);
      const text = pick(texts(fragment));
      const at = below(fragment.length + 1);
      const kind = below(10);
      if (kind < 3 || !text) fragment.insert(at, Array.from({ length: kind === 0 ? 20 : 1 }, block));
      else if (kind === 3 && fragment.length > 0) fragment.delete(Math.min(at, fragment.length - 1), 1);
      else if (kind === 4) fragment.delete(at, below(fragment.length - at + 1));
      else if (kind === 5 && text.length > 0) text.delete(below(text.length), 1);
      else if (kind === 6 && text.length > 0) text.format(0, below(text.length) + 1, { bold: true });
      else if (kind === 7) text.insertEmbed(below(text.length + 1), { type: "image" });
      else text.insert(below(text.length + 1), words());
    };

    for (let step = 0; step < 150; step++) {
      const kind = below(12);
      if (kind === 0) history.undo();
      else if (kind === 1) history.redo();
      else if (kind === 2) {
        edit(other);
        Y.applyUpdate(doc, Y.encodeStateAsUpdate(other));
      } else if (kind === 3) Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
      else if (kind === 4) doc.transact(() => [edit, edit, edit].forEach((one) => one(doc)));
      else edit(doc);
      // Not always, so that several changes also pile up between two counts.
      if (below(3) > 0) expectFullCount(doc, counter);
    }
    expectFullCount(doc, counter);
  });

  it("keeps up with the real editor", async () => {
    const doc = new Y.Doc();
    const editor = openLive(doc);
    await settle();
    const counter = new TextCounter(doc);
    const steps: (() => void)[] = [
      () => editor.commands.insertContent({ type: "text", text: "It was late" }),
      () => editor.commands.splitBlock(),
      () => editor.commands.insertContent({ type: "paragraph", content: [{ type: "text", text: "and dark. " }] }),
      () => editor.commands.insertContent(Array.from({ length: 30 }, (_, i) => ({ type: "paragraph", content: [{ type: "text", text: `Pasted block ${i}` }] }))),
      () => editor.commands.toggleBulletList(),
      () => editor.commands.toggleBlockquote(),
      () => editor.commands.insertContent({ type: "hardBreak" }),
      () => editor.commands.insertContent({ type: "sceneBreak" }),
      () => void undo(editor.state),
      () => void undo(editor.state),
      () => void redo(editor.state),
      () => editor.commands.deleteRange({ from: 3, to: 60 }),
      () => editor.commands.selectAll() && editor.commands.deleteSelection(),
    ];
    const seen: number[] = [];
    for (const step of steps) {
      step();
      expectFullCount(doc, counter);
      seen.push(counter.stats.words);
    }
    // The steps did what they say: the pasted blocks came, went with the undo and came back.
    expect(seen).toEqual([3, 3, 5, 95, 95, 95, 95, 95, 95, 5, 95, 84, 0]);
  });
});

describe("numbers of open drafts", () => {
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  let server: FakeServer;
  let sessions: Sessions;

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2_026, 5, 10, 12) });
    server = new FakeServer();
    server.count = (doc) => countWords(plainText(doc));
    sessions = new Sessions(new FakeProfile(server).window());
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  async function open(id: string) {
    const close = sessions.open(id, () => {});
    await wait(0);
    return { doc: sessions.view(id).doc!, close };
  }

  it("counts unsaved words until a save has reported them, and what is typed during it", async () => {
    addParagraph(server.doc, "four words are here");
    const { doc } = await open("a");
    sessions.onCounts(() => {}, "book");
    server.today = { project: 10, all: 30 };
    await wait(30_000);
    expect([sessions.stats("a")?.words, sessions.unsavedWords("a"), sessions.today("book"), sessions.today(null)]).toEqual([4, 0, 10, 30]);

    typeIn(doc, 0, " and more");
    expect([sessions.unsavedWords("a"), sessions.today("book"), sessions.today(null)]).toEqual([2, 12, 32]);

    const held = gate();
    server.intercept = async (merge) => {
      const answer = merge();
      await held.passed;
      return { ...answer, today: { project: 12, all: 32 } };
    };
    await wait(800);
    typeIn(doc, 0, " still");
    expect(sessions.today("book")).toBe(13);
    held.open();
    await wait(0);
    expect([sessions.unsavedWords("a"), sessions.today("book"), sessions.today(null)]).toEqual([1, 13, 33]);
  });

  it("takes deleted words off today's number at once, but no more than were written in that book", async () => {
    addParagraph(server.doc, "four words are here");
    server.today = { project: 6, all: 30 };
    const { doc } = await open("a");
    sessions.onCounts(() => {}, "book");
    removeParagraph(doc, 0);
    expect([sessions.unsavedWords("a"), sessions.today("book"), sessions.today(null)]).toEqual([-4, 2, 26]);
    server.today = { project: 3, all: 27 };
    await wait(30_000);
    expect([sessions.today("book"), sessions.today(null)]).toEqual([3, 27]);

    addParagraph(doc, "old text that was here before");
    server.today = { project: 3, all: 27 };
    await wait(30_000);
    removeParagraph(doc, 0);
    expect([sessions.today("book"), sessions.today(null)]).toEqual([0, 24]);
  });

  it("goes by the stats after a chapter was deleted, unless a save was answered while they were read", async () => {
    server.today = { project: 10, all: 30 };
    await open("a");
    sessions.onCounts(() => {}, "book");
    await wait(5);
    const day = localDay();
    sessions.hearToday("book", { day, project: 4, all: 24 }, Date.now());
    expect([sessions.today("book"), sessions.today(null)]).toEqual([4, 24]);
    server.today = { project: 5, all: 25 };
    const askedAt = Date.now();
    await wait(30_000);
    sessions.hearToday("book", { day, project: 4, all: 24 }, askedAt);
    expect([sessions.today("book"), sessions.today(null)]).toEqual([5, 25]);
  });

  it("keeps counting in a draft opened without a connection", async () => {
    addParagraph(server.doc, "one two");
    const first = await open("a");
    first.close();
    await wait(1_000);
    expect(sessions.stats("a")).toBeNull();
    expect(sessions.unsavedWords("a")).toBe(0);

    server.intercept = () => {
      throw new ApiError("offline", "no network");
    };
    const { doc } = await open("a");
    expect(sessions.unsavedWords("a")).toBe(0);
    typeIn(doc, 0, " three");
    expect([sessions.stats("a")?.words, sessions.unsavedWords("a")]).toEqual([3, 1]);
  });

  it("adds up two open drafts, whichever answer arrives first", async () => {
    const servers: Record<string, FakeServer> = { a: new FakeServer(), b: new FakeServer() };
    let project = 0;
    const gates = { a: gate(), b: gate() };
    for (const id of ["a", "b"] as const) {
      servers[id].count = (doc) => countWords(plainText(doc));
      addParagraph(servers[id].doc, "start");
    }
    const profile = new FakeProfile(server);
    const browser = { ...profile.window(), send: (id: string, request: Parameters<FakeServer["transport"]>[0]) => servers[id].transport(request) };
    sessions = new Sessions(browser);
    sessions.onCounts(() => {}, "book");
    const a = await open("a");
    const b = await open("b");
    for (const id of ["a", "b"] as const) {
      servers[id].intercept = async (merge) => {
        const answer = merge();
        project += 1;
        const today = { project, all: project };
        await gates[id].passed;
        return { ...answer, today };
      };
    }
    typeIn(a.doc, 0, " more");
    await wait(10);
    typeIn(b.doc, 0, " more");
    expect(sessions.today("book")).toBe(2);
    await wait(800);
    gates.b.open();
    await wait(10);
    gates.a.open();
    await wait(0);
    expect([sessions.unsavedWords("a"), sessions.unsavedWords("b")]).toEqual([0, 0]);
    expect(sessions.today("book")).toBe(2);
  });

  it("starts again at midnight, and leaves other books' drafts out", async () => {
    server.today = { project: 10, all: 30 };
    const stop = sessions.onCounts(() => {}, "book");
    const { close } = await open("a");
    expect(sessions.today("book")).toBe(10);
    vi.setSystemTime(new Date(2_026, 5, 11, 0, 1));
    expect([sessions.today("book"), sessions.today(null)]).toEqual([0, 0]);

    close();
    stop();
    sessions.onCounts(() => {}, "other");
    expect(sessions.today("other")).toBeNull();
    server.today = { project: 3, all: 33 };
    const { doc } = await open("b");
    addParagraph(doc, "new words");
    expect([sessions.today("other"), sessions.today(null)]).toEqual([5, 35]);
    expect(sessions.today("book")).toBe(0);
  });

  it("tells those who show numbers about every key, and those who show the document about none but the first", async () => {
    const { doc } = await open("a");
    addParagraph(doc, "a");
    const redraw = vi.fn();
    sessions.open("a", redraw);
    const count = vi.fn();
    const stop = sessions.onCounts(count);
    for (const key of "bcd") typeIn(doc, 0, key);
    expect(count).toHaveBeenCalledTimes(3);
    expect(redraw).not.toHaveBeenCalled();
    stop();
    typeIn(doc, 0, "e");
    expect(count).toHaveBeenCalledTimes(3);
  });
});
