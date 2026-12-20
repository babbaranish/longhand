import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JSONContent } from "@tiptap/core";
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from "pdf-lib";
import { chromium, type Browser } from "playwright-core";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { attachment } from "@/app/api/projects/[id]/export/filename";
import { GET } from "@/app/api/projects/[id]/export/route";
import { bookHtml, bookSections, escapeHtml, safeHref, type BookSection } from "@/server/export/html";
import type { Book, BookChapter } from "@/server/export/model";
import { planLayout, planLeaves, sectionPages, toPdf } from "@/server/export/pdf";

// Nothing here reads the database.
vi.mock("@/server/export/model", async (original) => ({
  ...(await original<typeof import("@/server/export/model")>()),
  loadBook: vi.fn(async () => bookOf({ title: "Été" }, p("Hello."))),
}));
vi.mock("@/server/session", () => ({ getUserId: async () => "user" }));
// Keeps the real function, and records the HTML that was printed.
vi.mock("@/server/export/html", async (original) => {
  const real = await original<typeof import("@/server/export/html")>();
  return { ...real, bookHtml: vi.fn(real.bookHtml) };
});

const text = (value: string, ...marks: JSONContent[]): JSONContent => ({ type: "text", text: value, marks: marks as never });
const p = (...content: (string | JSONContent)[]): JSONContent => ({
  type: "paragraph",
  content: content.map((c) => (typeof c === "string" ? text(c) : c)),
});
const doc = (...content: JSONContent[]): JSONContent => ({ type: "doc", content });
const scene: JSONContent = { type: "sceneBreak" };

const PROSE = [
  "The ferry came in late on the evening the lamp went out, and nobody on the quay could agree afterwards which of the two had happened first.",
  "Maren counted the passengers as they crossed the gangplank, because counting was what her father had taught her to do with strangers. Eleven, and a dog. The dog looked the most certain of its welcome.",
  "“You’ll be the keeper’s girl,” said the last of them, a tall man with a surveyor’s case strapped across his back. He did not say it as a question, so she did not answer it as one.",
  "“The keeper’s dead,” she said. “I’m the keeper.”",
  "He took off his hat. Rain ran from the brim on to his boots, and he watched it go with an expression of great attention, as though the water had been about to tell him something and had thought better of it.",
  "Behind them the harbour had begun its nightly business of disappearing. First the far wall went, then the moored boats one by one, and at last the lights in the chandler’s window, which had burned without interruption since 1871 and which the town had come to regard as a kind of star.",
  "She led him up by the goat path. There was a proper road, but it belonged to the company now, and she had made a promise to herself about that road.",
  "The house had been built by a man who distrusted wind. Its walls were a yard thick and its windows no larger than a tea tray, and inside, even in the worst of the winter gales, a candle flame would stand as straight as a pencil. People who visited for the first time tended to lower their voices without knowing why.",
  "“How long has it been dark?” he asked.",
  "“Nine days.”",
  "“And nobody has come?”",
  "“You’ve come,” said Maren, and set the kettle down rather harder than she had intended.",
  "It was her habit, when she could not sleep, to go through the rooms of the lighthouse in her mind, from the coal store upwards, touching each thing in its place. The brass oil can with its long absurd neck. The ledger. The speaking tube that had never, in her lifetime, carried any voice but the weather’s. By the time she reached the lantern room she was usually asleep, and so in her imagination the lamp itself had grown indistinct, a brightness without any particular shape.",
  "In the morning the fog had gone and the sea lay flat and blameless under a white sky. Three gulls stood along the rail at equal distances, like punctuation.",
  "The surveyor unpacked his instruments on the kitchen table. He handled them with an unselfconscious tenderness that she found, against her better judgement, reassuring: a theodolite, a folding rule, a set of brass weights in a velvet tray, and a notebook so swollen with damp that it would no longer close.",
  "He wrote down everything. He wrote down the height of the step, the colour of the lichen, the name of the goat. When she asked him what possible use the company could have for the name of the goat, he considered the matter seriously before admitting that he had no idea.",
  "“Then why put it in?”",
  "“Because it’s true,” he said, “and because I’ve noticed that the things I leave out are always the things they ask me about afterwards.”",
  "That afternoon they walked the boundary together. The old stones were still there, though the bracken had swallowed most of them, and at each one he knelt and scraped at the moss until he found the mark. She had lived on the headland for twenty-six years and had never known that the stones were numbered.",
  "There were meant to be forty. They found thirty-nine, and then the light failed, and they stood for a while at the place where the last one should have been, looking down at nothing more remarkable than a patch of flattened grass.",
  "Old Tobias kept the post office and, by general understanding, everybody’s secrets. He weighed her letter twice, turned it over, and remarked that the mainland was an uncommonly long way to send so few words.",
  "“They’re good ones,” said Maren.",
  "She had not expected to miss the sound of the mechanism. For as long as she could remember it had been the pulse of the house, a slow iron heartbeat that carried down through the stair and into the bedframes, and now that it had stopped she woke a dozen times a night to listen for it, as one might wake to listen for the breathing of a child.",
  "What she remembered afterwards was not the storm itself but the quarter of an hour before it, when every sound on the headland became suddenly and unreasonably distinct. She could hear the rope tapping at the flagpole. She could hear the surveyor turning a page two floors below. She could hear, or believed that she could, the slow incomprehensible conversation of the stones.",
  "Nobody spoke on the way down. The path was narrow and slick with rain, and each of them was occupied with the private arithmetic of where to put a foot.",
  "“Well,” said the surveyor at last, when they had reached the bottom and it was plain that somebody would have to say something, “I suppose that settles the question of the fortieth stone.”",
];
const prose = (from: number, count: number) => Array.from({ length: count }, (_, i) => p(PROSE[(from + i) % PROSE.length]));

const TITLES = [
  "The Last Ferry", "A House Against the Wind", "Nine Days Dark", "", "The Name of the Goat", "Thirty-nine Stones",
  "What the Ledger Said, and What Maren Chose to Leave Out of It", "Uncommonly Few Words", "<script>alert(1)</script>",
  "The Speaking Tube", "A Quarter of an Hour", "The Fortieth Stone",
];

async function sampleBook(): Promise<Book> {
  // A lighthouse in raw pixels: the image service turns off SVG decoding for the whole process.
  const [width, height] = [1200, 760];
  const pixels = Buffer.from(Array.from({ length: width * height }, (_, i) => {
    const [x, y] = [i % width, Math.floor(i / width)];
    if (y > 560) return 85;
    if (y > 160 && Math.abs(x - 609) < 18 + y / 40) return y < 230 ? 120 : 34;
    return x > 630 && Math.abs(y - 200) < (x - 630) / 5 ? 221 : 243;
  }));
  const bytes = await sharp(pixels, { raw: { width, height, channels: 1 } }).webp().toBuffer();
  const image = { bytes: new Uint8Array(bytes), width, height };

  const chapters = TITLES.map((title, i): BookChapter => {
    const start = i * 7;
    const scenes = [doc(...prose(start, 22 + (i % 4) * 5), p()), doc(...prose(start + 9, 14 + (i % 3) * 6))];
    if (i === 1) {
      scenes[0].content!.splice(
        4, 0,
        { type: "image", attrs: { assetId: "lighthouse", alt: 'The light at "Skerry" <dark>' } },
        p("The ", text("Skerry Light", { type: "italic" }), " is described in ", text("the pilot’s handbook", { type: "link", attrs: { href: "https://example.com/pilot?a=1&b=2" } }), " as ", text("unreliable", { type: "bold" }), ", and in ", text("a later edition", { type: "link", attrs: { href: "javascript:alert(1)" } }), " as ", text("picturesque", { type: "strike" }, { type: "underline" }), "."),
        { type: "heading", attrs: { level: 1 }, content: [text("From the inventory")] },
        p("She found the list folded into the back of the ledger, in her father’s smallest handwriting."),
        { type: "orderedList", attrs: { start: 1 }, content: ["One lamp, with its glass.", "Oil, 14 gallons, of which 3 are doubtful and ought to be used first, before the cold weather thickens them.", "A goat."].map((t) => ({ type: "listItem", content: [p(t)] })) },
        p("Below it, in another ink, were the things he had meant to buy:"),
        { type: "bulletList", content: ["rope", "more rope"].map((t) => ({ type: "listItem", content: [p(t)] })) },
        { type: "blockquote", content: [p("Keep the light and the light will keep you. This was the whole of the instruction I was given, and I have never been able to improve upon it."), p("As to the goat, use your judgement.")] },
        p("She read it through and put it back exactly as it had been."),
        { type: "paragraph", attrs: { textAlign: "center" }, content: [text("SKERRY LIGHT"), { type: "hardBreak" }, text("Closed until further notice")] },
      );
    }
    if (i === 8) scenes[0].content!.unshift(p("She typed <script>alert('hello')</script> & waited. Nothing happened, which was the correct result. Łódź, Dvořák, naïve, 1234567890."));
    return { id: `c${i}`, kind: "chapter", number: i + 1, title, scenes };
  });

  return {
    project: {
      title: "The Keeper of Skerry Light", subtitle: "A novel in three parts",
      frontMatter: {
        author: "Ines Halloran",
        copyright: "Copyright © 2026 Ines Halloran\n\nAll rights reserved. No part of this book may be reproduced without the written permission of the author.\n\nThis is a work of fiction. Names, places and goats are products of the author’s imagination.\n\nFirst edition",
        dedication: "For everyone who left a light on",
        acknowledgements: "Thank you to the keepers, past and present, who answered my letters.\n\nThank you also to the goat.",
      },
    } as Book["project"],
    front: [{ id: "f1", kind: "page", number: null, title: "A note on the tides", scenes: [doc(...prose(5, 3))] }],
    parts: [
      { title: "The Dark", chapters: chapters.slice(0, 4) },
      { title: "The Survey", chapters: chapters.slice(4, 8) },
      { title: "The Light", chapters: chapters.slice(8) },
    ],
    back: [{ id: "b1", kind: "page", number: null, title: "About the author", scenes: [doc(p("Ines Halloran lives on an island with no goats."))] }],
    images: new Map([["lighthouse", image]]),
  };
}

const bookOf = (project: Partial<Book["project"]>, ...content: JSONContent[]): Book => ({
  project: { title: "T", subtitle: "", frontMatter: {}, ...project } as Book["project"],
  front: [], back: [], images: new Map(),
  parts: [{ title: null, chapters: [{ id: "c", kind: "chapter", number: 1, title: "", scenes: [doc(...content)] }] }],
});
const body = (book: Book) => bookHtml(book).split('<div class="text">')[1].split("</div></section>")[0];

describe("book HTML", () => {
  it("escapes text and attributes", () => {
    expect(escapeHtml(`<a b="c" d='e'>&amp;`)).toBe("&lt;a b=&quot;c&quot; d=&#39;e&#39;&gt;&amp;amp;");
    const evil = `</style></title><script>x</script>"'`;
    const html = bookHtml(
      bookOf(
        { title: evil, subtitle: evil, frontMatter: { author: evil, copyright: evil, dedication: evil, acknowledgements: evil } },
        p(evil, text("l", { type: "link", attrs: { href: `https://a.example/"><script>` } })),
      ),
    );
    expect(html).not.toContain("<script");
    expect(html.match(/<\/style>/g)).toHaveLength(1);
  });

  it("links only to web and mail addresses", () => {
    expect(safeHref("https://a.example/x")).toBe("https://a.example/x");
    expect(safeHref("mailto:a@b.example")).toBe("mailto:a@b.example");
    for (const bad of ["javascript:alert(1)", " java\nscript:alert(1)", "data:text/html,x", "file:///etc/passwd", "/local", "", null, 4]) {
      expect(safeHref(bad)).toBeNull();
    }
    expect(body(bookOf({}, p(text("hi", { type: "link", attrs: { href: "javascript:alert(1)" } }))))).toBe("<p>hi</p>");
  });

  it("keeps the text inside nodes it does not know", () => {
    expect(body(bookOf({}, { type: "mystery", content: [p("kept")] }))).toBe("<p>kept</p>");
  });

  it("joins scenes with one break and trims stray breaks and blank lines", () => {
    const book = bookOf({}, scene, p("a"), p(), p(), p("b"), p(), scene);
    book.parts[0].chapters[0].scenes.push(doc(scene, p("c"), p(), scene));
    expect(body(book).replace(/<div class="scene-break".*?<\/div>/g, "*")).toBe('<p>a</p><p class="gap"></p><p>b</p>*<p>c</p>');
  });
});

describe("download name", () => {
  it("keeps titles from breaking the header", () => {
    const value = attachment(`Évil"; filename="x.exe\r\nSet-Cookie: a=1/..\\ 夜 \u202efdp`, "pdf");
    expect(value).toMatch(/^attachment; filename="[A-Za-z0-9 _-]+\.pdf"; filename\*=UTF-8''[A-Za-z0-9%._~!*-]+\.pdf$/);
    expect(decodeURIComponent(value.split("''")[1])).toContain("夜");
    expect(() => new Headers({ "Content-Disposition": value })).not.toThrow();
  });
  it("always has a name", () => {
    expect(attachment("夜", "txt")).toBe(`attachment; filename="Untitled.txt"; filename*=UTF-8''%E5%A4%9C.txt`);
    expect(attachment("..", "txt")).toBe(`attachment; filename="Untitled.txt"; filename*=UTF-8''Untitled.txt`);
    expect(attachment("a\ud800", "txt")).toContain("UTF-8''a.txt");
  });
});

describe("download route", () => {
  const get = (format: string, site?: string) =>
    GET(
      new Request(`http://localhost:3210/api/projects/x/export?format=${format}`, { headers: site ? { "Sec-Fetch-Site": site } : {} }),
      { params: Promise.resolve({ id: "3f0c8a52-6f0b-4d58-9a55-0d8f7c1b2a10" }) },
    );

  it("sends the file as a private download", async () => {
    for (const site of [undefined, "same-origin", "none"]) {
      const response = await get("txt", site);
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      expect(response.headers.get("Content-Disposition")).toBe(`attachment; filename="Ete.txt"; filename*=UTF-8''%C3%89t%C3%A9.txt`);
      expect(await response.text()).toContain("Hello.");
    }
  });

  it("refuses other sites and unknown formats", async () => {
    expect((await get("txt", "cross-site")).status).toBe(403);
    expect((await get("txt", "same-site")).status).toBe(403);
    expect((await get("exe")).status).toBe(400);
  });
});

describe("page plan", () => {
  const section = (id: string, kind: BookSection["kind"], recto = false) => ({ id, kind, recto, label: null, title: "x" });
  const sections = [section("f", "front"), section("p", "part", true), section("c", "chapter", true), section("d", "chapter")];

  it("adds blank pages so parts start on the right, and stays put when printed again", () => {
    const first = planLayout(sections, new Map([["f", 2], ["p", 4], ["c", 5], ["d", 7]]), new Set());
    expect(first).toEqual({ pages: new Map([["f", 2], ["p", 5], ["c", 7], ["d", 9]]), blanks: new Set(["p", "c"]) });
    expect(planLayout(sections, first.pages, first.blanks)).toEqual(first);
  });

  it("puts running heads only on ordinary pages", () => {
    const leaves = planLeaves(9, sections, { pages: new Map([["f", 2], ["p", 5], ["c", 7], ["d", 9]]), blanks: new Set(["p", "c"]) });
    expect(leaves.map((l) => (l.header ? "H" : "-") + (l.folio ? "F" : "-"))).toEqual(["--", "-F", "-F", "--", "--", "--", "-F", "HF", "-F"]);
  });
});

it("says what to do when Chrome is missing", async () => {
  vi.spyOn(chromium, "launch").mockRejectedValueOnce(new Error("Chromium distribution 'chrome' is not found at /Applications"));
  await expect(toPdf(bookOf({}, p("x")))).rejects.toThrow(/needs Google Chrome installed/);
});

it("starts Chrome in its sandbox and without our secrets", async () => {
  vi.stubEnv("AUTH_SECRET", "secret");
  vi.stubEnv("DATABASE_URL", "postgres://secret");
  const launch = vi.spyOn(chromium, "launch").mockRejectedValueOnce(new Error("stop here"));
  await expect(toPdf(bookOf({}, p("x")))).rejects.toThrow("stop here");
  const options = launch.mock.lastCall![0]!;
  expect(options.chromiumSandbox).toBe(true);
  expect(options.env).toEqual({ PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR });
  vi.unstubAllEnvs();
});

it("gives up after 60 seconds, closes Chrome and lets the next export start", async () => {
  vi.useFakeTimers();
  try {
    const close = vi.fn(async () => {});
    const stuck = { newContext: () => new Promise(() => {}), close } as unknown as Browser;
    const launch = vi.spyOn(chromium, "launch").mockResolvedValueOnce(stuck).mockRejectedValueOnce(new Error("next one"));
    launch.mockClear();
    const first = expect(toPdf(bookOf({}, p("x")))).rejects.toThrow(/took too long/);
    const second = expect(toPdf(bookOf({}, p("x")))).rejects.toThrow("next one");
    await vi.advanceTimersByTimeAsync(59_000);
    expect(close).not.toHaveBeenCalled();
    expect(launch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    await Promise.all([first, second]);
    expect(close).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

/** Share of dark pixels between two heights of a page, 0 at the top and 1 at the foot. */
async function ink(pdf: PDFDocument, number: number, from: number, to: number) {
  const single = await PDFDocument.create();
  single.addPage((await single.copyPages(pdf, [number - 1]))[0]);
  const folder = mkdtempSync(join(tmpdir(), "longhand-pdf-"));
  try {
    writeFileSync(join(folder, "page.pdf"), await single.save());
    execFileSync("sips", ["-s", "format", "png", join(folder, "page.pdf"), "--out", join(folder, "page.png")], { stdio: "ignore" });
    const image = sharp(join(folder, "page.png")).flatten({ background: "white" }).greyscale();
    const { width, height } = await image.metadata();
    const top = Math.round(height * from);
    const pixels = await image.extract({ left: 0, top, width, height: Math.round(height * to) - top }).raw().toBuffer();
    return pixels.filter((v) => v < 128).length / pixels.length;
  } finally {
    rmSync(folder, { recursive: true });
  }
}

describe.skipIf(!existsSync("/Applications/Google Chrome.app"))("PDF made by Chrome", () => {
  it("sets a whole novel with a contents page that matches the real pages", { timeout: 90_000 }, async () => {
    const book = await sampleBook();
    const bytes = await toPdf(book);
    // To look at the pages: SAMPLE_PDF=/some/folder/sample.pdf npx vitest run tests/export/pdf.test.ts
    if (process.env.SAMPLE_PDF) writeFileSync(process.env.SAMPLE_PDF, bytes);
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false });

    expect(pdf.getPage(0).getSize()).toEqual({ width: 432, height: 648 });
    expect(pdf.getTitle()).toBe(book.project.title);
    expect(pdf.getAuthor()).toBe("Ines Halloran");

    const pages = sectionPages(pdf);
    const printed = vi.mocked(bookHtml).mock.results.at(-1)!.value as string;
    const contents = [...printed.matchAll(/<td class="number"><a href="#(s\d+)">(\d+)<\/a>/g)].map((m) => [m[1], Number(m[2])] as const);
    expect(contents).toHaveLength(15);
    for (const [id, number] of contents) expect(number).toBe(pages.get(id));

    const sections = bookSections(book);
    const starts = sections.map((s) => pages.get(s.id)!);
    expect(starts).toEqual([...new Set(starts)].sort((a, b) => a - b));
    sections.forEach((s, i) => {
      if (s.recto) expect(starts[i] % 2).toBe(1);
    });

    // The running heads are laid over the text and must not hide it. Opening pages have no head; blank pages have nothing.
    const chapter = pages.get(sections.find((s) => s.kind === "chapter")!.id)!;
    expect(await ink(pdf, chapter + 1, 0.12, 0.88)).toBeGreaterThan(0.03);
    expect(await ink(pdf, chapter + 1, 0, 0.09)).toBeGreaterThan(0);
    expect(await ink(pdf, chapter, 0, 0.09)).toBe(0);
    expect(await ink(pdf, chapter - 1, 0, 1)).toBe(0);

    const uris = pdf.getPages().flatMap((page) =>
      (page.node.Annots()?.asArray() ?? []).flatMap((_, i) => {
        const action = page.node.Annots()!.lookup(i, PDFDict).lookupMaybe(PDFName.of("A"), PDFDict);
        return action?.lookupMaybe(PDFName.of("URI"), PDFString)?.asString() ?? [];
      }),
    );
    expect(uris).toEqual(["https://example.com/pilot?a=1&b=2"]);

    // Second part, third chapter: a title long enough to wrap.
    const child = (item: PDFDict, key: string) => item.lookup(PDFName.of(key), PDFDict);
    let bookmark = child(child(pdf.catalog, "Outlines"), "First");
    while (bookmark.lookup(PDFName.of("Title"), PDFString, PDFHexString).decodeText() !== "The Survey") bookmark = child(bookmark, "Next");
    bookmark = child(child(child(bookmark, "First"), "Next"), "Next");
    expect(bookmark.lookup(PDFName.of("Title"), PDFHexString).decodeText()).toBe(`Chapter 7: ${TITLES[6]}`);
  });

  it("runs no scripts and aborts every request, even if unsafe markup got through", { timeout: 90_000 }, async () => {
    const real = vi.mocked(bookHtml).getMockImplementation()!;
    const requests: string[] = [];
    const launch = chromium.launch.bind(chromium);
    vi.spyOn(chromium, "launch").mockImplementationOnce(async (options) => {
      const browser = await launch(options);
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (contextOptions) => {
        const context = await newContext(contextOptions);
        context.on("requestfailed", (request) => requests.push(`${request.url()} ${request.failure()?.errorText}`));
        return context;
      };
      return browser;
    });
    // Nothing listens on this port, so a request that is let through fails with a different error.
    const unsafe = '<img src="http://127.0.0.1:59999/img"><script>new Image().src = "http://127.0.0.1:59999/script"</script>';
    vi.mocked(bookHtml).mockImplementation((...args) => real(...args).replace(/<meta http-equiv[^>]*>/, "").replace("</body>", `${unsafe}</body>`));
    try {
      await toPdf(bookOf({}, p("x")));
    } finally {
      vi.mocked(bookHtml).mockImplementation(real);
    }
    expect(new Set(requests)).toEqual(new Set(["http://127.0.0.1:59999/img net::ERR_FAILED"]));
  });

  it("handles a one chapter story with no author", { timeout: 90_000 }, async () => {
    const pdf = await PDFDocument.load(await toPdf(bookOf({}, p("Short."))));
    expect(pdf.getPageCount()).toBe(5);
    expect(sectionPages(pdf).get("s0")).toBe(5);
  });
});
