import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";

/** Everything inside a Word file, markup included. */
export const docxSource = (path: string) => execFileSync("unzip", ["-p", path], { encoding: "latin1", maxBuffer: 64 * 1024 * 1024 });

/** The text of a Word file. A .docx is a zip with the text in one XML file. */
export const docxText = (path: string) =>
  execFileSync("unzip", ["-p", path, "word/document.xml"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "");

/** The text of a PDF, read by macOS itself, so it proves that the text can be selected and searched. */
export function pdfText(path: string): string {
  const script = `ObjC.import("Quartz"); function run(argv) {
    return ObjC.unwrap($.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0])).string); }`;
  return execFileSync("osascript", ["-l", "JavaScript", "-e", script, path], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .replace(/\s+/g, " ");
}

/** Downloads the book from its details page. `row` is the name of the format there. */
export async function download(page: Page, row: string) {
  const waiting = page.waitForEvent("download", { timeout: 90_000 });
  await page.getByRole("listitem").filter({ hasText: row }).getByRole("button", { name: "Download" }).click();
  const file = await waiting;
  return { name: file.suggestedFilename(), path: await file.path() };
}
