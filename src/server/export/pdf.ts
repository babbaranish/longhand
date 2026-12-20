import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFString, type PDFRef } from "pdf-lib";
import { chromium, type Browser, type Page } from "playwright-core";
import { AppError } from "@/server/errors";
import { bookHtml, bookSections, leavesHtml, type BookSection, type Layout, type Leaf } from "./html";
import type { Book } from "./model";

const TIMEOUT_MS = 60_000;
const MAX_PASSES = 4;

let queue: Promise<unknown> = Promise.resolve();

/** The book as a 6 by 9 inch PDF. One export runs at a time: each one starts its own Chrome. */
export function toPdf(book: Book): Promise<Uint8Array> {
  const result = queue.then(() => withBrowser((page) => typeset(book, page)));
  queue = result.catch(() => {});
  return result;
}

async function withBrowser<T>(work: (page: Page) => Promise<T>): Promise<T> {
  const deadline = Date.now() + TIMEOUT_MS;
  const browser = await launch();
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new AppError("server", "The PDF took too long to make. Try again, or export to Word instead.")),
        deadline - Date.now(),
      );
    });
    return await Promise.race([openPage(browser).then(work), timeout]);
  } finally {
    clearTimeout(timer);
    await browser.close();
  }
}

async function launch(): Promise<Browser> {
  // By default Playwright turns Chrome's sandbox off and hands it our whole environment, secrets included.
  const { PATH, HOME, TMPDIR, CHROME_PATH } = process.env;
  try {
    return await chromium.launch({
      // The Docker image names its own Chromium. Anywhere else it is the installed Google Chrome.
      ...(CHROME_PATH ? { executablePath: CHROME_PATH } : { channel: "chrome" }),
      headless: true,
      timeout: TIMEOUT_MS,
      chromiumSandbox: true,
      env: { PATH, HOME, TMPDIR },
    });
  } catch (error) {
    if (error instanceof Error && /is not found at/.test(error.message)) {
      throw new AppError(
        "server",
        "PDF export needs Google Chrome installed on this computer. Word and plain text export still work.",
      );
    }
    if (CHROME_PATH) {
      console.error("Chromium did not start:", error); // before any text of the book is loaded
      throw new AppError(
        "server",
        "PDF export could not start Chromium safely on this computer. Word and plain text export still work.",
      );
    }
    throw error;
  }
}

async function openPage(browser: Browser) {
  // The page is our own escaped HTML. With no scripts and no network, a mistake there still cannot do anything.
  const context = await browser.newContext({ javaScriptEnabled: false, serviceWorkers: "block" });
  await context.route("**/*", (route) => route.abort());
  return context.newPage();
}

async function print(page: Page, html: string) {
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return PDFDocument.load(await page.pdf({ preferCSSPageSize: true, printBackground: true, tagged: true, outline: true }));
}

async function typeset(book: Book, page: Page): Promise<Uint8Array> {
  const sections = bookSections(book);
  let layout: Layout = { pages: new Map(), blanks: new Set() };
  let pdf = await print(page, bookHtml(book));
  let pages = sectionPages(pdf);
  // Page numbers and blank pages are known only after printing, and adding them could move things, so check again.
  for (let pass = 2; pass <= MAX_PASSES; pass++) {
    // Better no file than a contents page with missing numbers.
    if (pages.size !== sections.length) throw new Error("Chrome did not report every section's page");
    const next = planLayout(sections, pages, layout.blanks);
    if (sections.every(({ id }) => next.pages.get(id) === layout.pages.get(id))) break;
    layout = next;
    pdf = await print(page, bookHtml(book, layout));
    pages = sectionPages(pdf);
  }

  const leaves = planLeaves(pdf.getPageCount(), sections, { pages, blanks: layout.blanks });
  const overlay = await pdf.embedPdf(await print(page, leavesHtml(book, leaves)), leaves.map((_, i) => i));
  pdf.getPages().forEach((sheet, i) => {
    if (leaves[i].header || leaves[i].folio) sheet.drawPage(overlay[i]);
  });

  tidyBookmarks(pdf, sections);
  const { title, frontMatter } = book.project;
  pdf.setTitle(title, { showInWindowTitleBar: true });
  if (frontMatter.author) pdf.setAuthor(frontMatter.author);
  pdf.setCreator("Longhand");
  pdf.setProducer("Longhand");
  return pdf.save();
}

/** 1-based page of every section, from the named destinations Chrome writes for linked anchors. */
export function sectionPages(pdf: PDFDocument): Map<string, number> {
  const dests = pdf.catalog.lookupMaybe(PDFName.of("Dests"), PDFDict);
  const index = new Map(pdf.getPages().map((page, i) => [page.ref, i + 1]));
  const found = new Map<string, number>();
  for (const [name] of dests?.entries() ?? []) {
    const number = index.get(dests!.lookup(name, PDFArray).get(0) as PDFRef);
    if (number) found.set(name.decodeText(), number);
  }
  return found;
}

/** Chrome drops the space wherever a heading breaks over two lines, so chapter bookmarks are written again. */
function tidyBookmarks(pdf: PDFDocument, sections: BookSection[]) {
  const squash = (text: string) => text.replace(/\s+/g, "");
  const names = sections.map(({ label, title }) => [label, title].filter(Boolean));
  const tidy = new Map(names.map((name) => [squash(name.join("")), name.join(": ")]));
  const visit = (parent: PDFDict | undefined) => {
    let item = parent?.lookupMaybe(PDFName.of("First"), PDFDict);
    while (item) {
      const name = tidy.get(squash(item.lookup(PDFName.of("Title"), PDFString, PDFHexString).decodeText()));
      if (name) item.set(PDFName.of("Title"), PDFHexString.fromText(name));
      visit(item);
      item = item.lookupMaybe(PDFName.of("Next"), PDFDict);
    }
  };
  visit(pdf.catalog.lookupMaybe(PDFName.of("Outlines"), PDFDict));
}

/** Where everything lands once each right-hand section has a blank page before it if it needs one. */
export function planLayout(sections: BookSection[], printed: Layout["pages"], printedBlanks: Layout["blanks"]): Layout {
  const pages = new Map<string, number>();
  const blanks = new Set<string>();
  let shift = 0;
  for (const { id, recto } of sections) {
    if (printedBlanks.has(id)) shift--;
    let number = printed.get(id)! + shift;
    if (recto && number % 2 === 0) {
      blanks.add(id);
      shift++;
      number++;
    }
    pages.set(id, number);
  }
  return { pages, blanks };
}

/** Running heads on ordinary pages only. Numbers also on opening pages and front pages with text. */
export function planLeaves(count: number, sections: BookSection[], { pages, blanks }: Layout): Leaf[] {
  const starts = new Map(sections.map((s) => [pages.get(s.id), s.kind]));
  const empty = new Set([...blanks].map((id) => pages.get(id)! - 1));
  let current: BookSection["kind"] = "matter";
  return Array.from({ length: count }, (_, i) => {
    const opens = starts.get(i + 1);
    current = opens ?? current;
    const text = !empty.has(i + 1) && current !== "matter" && current !== "part";
    return { folio: text, header: text && !opens && current !== "front" };
  });
}
