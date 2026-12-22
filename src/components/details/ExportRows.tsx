"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { ApiError } from "@/lib/api";
import type { ApiErrorBody, ExportFormat } from "@/lib/types";

const LABEL: Record<ExportFormat, string> = { docx: "Word document", pdf: "PDF", epub: "e-book", txt: "plain text file" };

const ROWS: { format: ExportFormat; label: string; note: string }[] = [
  { format: "docx", label: "Word document (.docx)", note: "For editors, agents and anyone who works in Word." },
  { format: "pdf", label: "PDF, 6 by 9 inches", note: "Print size. A PDF can take up to a minute to build." },
  { format: "epub", label: "E-book (.epub)", note: "For Kindle, Apple Books and other readers." },
  { format: "txt", label: "Plain text (.txt)", note: "Words only, with no formatting, for pasting into other tools." },
];

export function ExportRows({ projectId }: { projectId: string }) {
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  async function download(format: ExportFormat) {
    setBusy(format);
    setError(null);
    setNotice(`Preparing the ${LABEL[format]}.`);
    try {
      const response = await fetch(`/api/projects/${projectId}/export?format=${format}`, { cache: "no-store" });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as ApiErrorBody | null;
        throw new ApiError(body?.error?.code ?? "server", body?.error?.message ?? "The export failed. Try again.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filenameFrom(response.headers.get("Content-Disposition"), `book.${format}`);
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(`Downloaded ${link.download}.`);
    } catch (caught) {
      setNotice("");
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Longhand can't reach the server. Try the export again when it's back.",
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-4">
      <p role="status" className="text-sm text-ink-soft">
        {notice}
      </p>
      <ul className="grid">
        {ROWS.map((row) => (
          <li key={row.format} className="flex items-start justify-between gap-4 border-b border-line py-4">
            <div className="grid gap-1">
              <span className="text-sm font-medium">{row.label}</span>
              <span className="text-sm text-ink-soft">{row.note}</span>
            </div>
            <Button
              variant="outline"
              size="sm"
              busy={busy === row.format}
              disabled={busy !== null && busy !== row.format}
              onClick={() => void download(row.format)}
            >
              {busy === row.format ? "Preparing" : "Download"}
            </Button>
          </li>
        ))}
        <li className="flex items-start justify-between gap-4 border-b border-line py-4">
          <div className="grid gap-1">
            <span className="text-sm font-medium">Longhand file (.longhand)</span>
            <span className="text-sm text-ink-soft">
              The whole book with its drafts, notes and images. You can import it into Longhand again.
            </span>
          </div>
          {/* A plain link, so the browser writes a large book straight to the disk. */}
          <a
            href={`/api/projects/${projectId}/backup`}
            download
            aria-label="Download a Longhand file"
            className="inline-flex h-7 shrink-0 items-center rounded-sm border border-line-strong px-2.5 text-xs font-medium transition-[background-color] duration-150 ease-out hover:bg-ink/8 active:bg-ink/12 touch:h-11"
          >
            Download
          </a>
        </li>
      </ul>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

function filenameFrom(header: string | null, fallback: string): string {
  const encoded = header?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return fallback;
    }
  }
  return header?.match(/filename="([^"]+)"/i)?.[1] ?? fallback;
}
