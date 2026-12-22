import "server-only";
import type { ExportFormat } from "@/lib/types";
import { toDocx } from "./docx";
import { toEpub } from "./epub";
import type { Book } from "./model";
import { toPdf } from "./pdf";
import { toTxt } from "./txt";

/** How each format is made, for downloads and for Google Drive. */
export const EXPORT_FILES: Record<ExportFormat, { mime: string; make: (book: Book) => string | Promise<Uint8Array> }> = {
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", make: toDocx },
  pdf: { mime: "application/pdf", make: toPdf },
  epub: { mime: "application/epub+zip", make: toEpub },
  txt: { mime: "text/plain; charset=utf-8", make: toTxt },
};
