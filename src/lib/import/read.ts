import { turns, UnreadableFile } from "./blocks";
import type { Found } from "./chapters";

export type FileKind = "longhand" | "docx" | "md" | "txt";
const KINDS: Record<string, FileKind> = { longhand: "longhand", docx: "docx", md: "md", markdown: "md", txt: "txt" };
const MB = 1024 * 1024;
/** Pictures count towards a Word file's size, but are never unpacked. */
const MAX_BYTES = { docx: 300 * MB, md: 20 * MB, txt: 20 * MB };

const extension = (name: string) => /\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? "";

/** Trying the same file again can't help. */
export class UnsupportedFile extends UnreadableFile {}

const HOW_TO: Record<string, string> = {
  doc: "Longhand can't read older .doc files. Open it in Word, choose Save As, pick Word Document (.docx), and choose the new file.",
  pages: "Longhand can't read Pages files. Open it in Pages, choose File, Export To, Word, and choose the .docx file it makes.",
  pdf: "Longhand can't read PDF files. Open it in Word or Google Docs, save it as .docx, and choose the new file.",
};

/** The kind of a file by its name, or why it can't be read. */
export function fileKind(name: string): FileKind {
  const kind = KINDS[extension(name)];
  if (kind) return kind;
  throw new UnsupportedFile(
    HOW_TO[extension(name)] ?? "Longhand can't read this kind of file. Choose a .longhand, .docx, .md or .txt file. Most writing programs can save as .docx.",
  );
}

export interface Manuscript {
  title: string;
  found: Found;
  notes: string[];
}

/** Reads a Word, Markdown or text file in the browser. Nothing is sent anywhere. */
export async function readManuscript(file: File, signal?: AbortSignal): Promise<Manuscript> {
  const kind = fileKind(file.name);
  if (kind === "longhand") throw new Error("Longhand files are read by the server.");
  if (file.size === 0) throw new UnreadableFile("This file is empty.");
  if (file.size > MAX_BYTES[kind]) throw new UnreadableFile(`This file is larger than ${MAX_BYTES[kind] / MB} MB, so it was not opened.`);

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new UnreadableFile("The file could not be opened. It may have been moved or changed. Choose it again.");
  }
  const turn = turns(signal);
  await turn();
  const parse = {
    docx: async () => (await import("./docx")).readDocx(bytes, turn),
    md: async () => (await import("./markdown")).readMarkdown((await import("./text")).decodeText(bytes)),
    txt: async () => import("./text").then(({ readText, decodeText }) => readText(decodeText(bytes))),
  }[kind];
  const { blocks, notes } = await parse();
  await turn();
  const found = (await import("./chapters")).findChapters(blocks);
  signal?.throwIfAborted();
  if (found.whole.words === 0 && found.title === null) throw new UnreadableFile("There is no text in this file.");
  return { title: (found.title ?? file.name.replace(/\.[^.]+$/, "").replace(/_+/g, " ").trim().slice(0, 300)) || "Imported book", found, notes };
}
