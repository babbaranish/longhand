"use client";
import { useState } from "react";
import { errorMessage } from "@/components/settings/actions";
import { Button } from "@/components/ui";
import type { ExportFormat } from "@/lib/types";
import { ConnectDriveDialog } from "./ConnectDriveDialog";
import { getDrive, isConnected, type SendRequest } from "./drive";
import { TransferRow } from "./TransferRow";
import { useTransfers } from "./useTransfers";

const FORMATS: { format: ExportFormat; label: string }[] = [
  { format: "docx", label: "Word" },
  { format: "pdf", label: "PDF" },
  { format: "txt", label: "Text" },
];

/** Saves one book to the writer's Google Drive folder. The first time, it sets Google Drive up and then goes on. */
export function DriveButton({ projectId, title }: { projectId: string; title: string }) {
  const { transfers, busy, error, warning, send, retry } = useTransfers();
  const [looking, setLooking] = useState(false);
  const [lookError, setLookError] = useState<string | null>(null);
  // What was asked for, while Google Drive is being set up for it.
  const [waiting, setWaiting] = useState<SendRequest | null>(null);
  const latest = transfers.find((transfer) => transfer.projectId === projectId);
  const otherBusy = transfers.some((transfer) => transfer.status === "running" && transfer.projectId !== projectId);
  const problem = lookError ?? error;

  async function ask(request: SendRequest) {
    setLooking(true);
    setLookError(null);
    try {
      if (isConnected(await getDrive())) await send(request);
      else setWaiting(request);
    } catch (caught) {
      setLookError(errorMessage(caught, "Could not start. Try again."));
    } finally {
      setLooking(false);
    }
  }

  return (
    <div role="group" aria-label={`Save “${title}” to Google Drive`} className="grid gap-3">
      <p className="text-sm text-ink-soft">
        A backup is a Longhand file with everything in this book: chapters, drafts, versions, notes and pictures.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          className="pointer-coarse:h-11"
          disabled={busy || looking}
          onClick={() => void ask({ kind: "backup", projectId })}
        >
          Back up this book
        </Button>
        {FORMATS.map(({ format, label }) => (
          <Button
            key={format}
            variant="quiet"
            className="pointer-coarse:h-11"
            disabled={busy || looking}
            onClick={() => void ask({ kind: "export", projectId, format })}
          >
            Save as {label}
          </Button>
        ))}
      </div>
      {otherBusy && <p className="text-sm text-ink-soft">Another copy is on its way. You can start this one when it is done.</p>}
      {problem && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
      {warning && (
        <p role="status" className="text-sm">
          {warning}
        </p>
      )}
      {latest && (
        <ul>
          <TransferRow transfer={latest} busy={busy} onRetry={() => void retry(latest.id)} />
        </ul>
      )}
      <ConnectDriveDialog
        open={waiting !== null}
        onClose={() => setWaiting(null)}
        onConnected={() => {
          setWaiting(null);
          if (waiting) void send(waiting);
        }}
      />
    </div>
  );
}
