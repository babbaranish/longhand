"use client";
import { useEffect, useRef, useState } from "react";
import { errorMessage } from "@/components/settings/actions";
import { Button } from "@/components/ui";
import type { DriveStatus, ExportFormat } from "@/lib/types";
import { ConnectDriveDialog } from "./ConnectDriveDialog";
import { getDrive, isConnected } from "./drive";
import { TransferRow } from "./TransferRow";
import { useTransfers } from "./useTransfers";

const FORMATS: { format: ExportFormat; label: string }[] = [
  { format: "docx", label: "Word" },
  { format: "pdf", label: "PDF" },
  { format: "epub", label: "E-book" },
  { format: "txt", label: "Text" },
];

/** Saves one book to the writer's Google Drive folder. Until there is one, it offers to set that up. */
export function DriveButton({ projectId, title }: { projectId: string; title: string }) {
  const { transfers, busy, error, warning, send, retry } = useTransfers();
  // undefined until the server has answered
  const [status, setStatus] = useState<DriveStatus | null | undefined>(undefined);
  const [lookError, setLookError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const connected = isConnected(status ?? null);
  const justConnected = useRef(false);
  const latest = transfers.find((transfer) => transfer.projectId === projectId);
  const otherBusy = transfers.some((transfer) => transfer.status === "running" && transfer.projectId !== projectId);
  const problem = lookError ?? error;

  useEffect(() => {
    getDrive().then(setStatus, (caught) =>
      setLookError(errorMessage(caught, "Could not look up Google Drive. Refresh the page to try again.")),
    );
  }, []);

  // The button that opened the dialog is gone by then, so the focus has nothing to go back to.
  useEffect(() => {
    if (justConnected.current) heading.current?.focus();
    justConnected.current = false;
  }, [connected]);

  return (
    <div role="group" aria-label={`Save “${title}” to Google Drive`} className="grid gap-3">
      <h3 ref={heading} tabIndex={-1} className="text-sm font-medium">
        Google Drive
      </h3>
      {status === undefined && !lookError && <p className="text-sm text-ink-soft">Looking up your folder.</p>}
      {status !== undefined && !connected && (
        <>
          <p className="text-sm text-ink-soft">Save copies of this book in a folder of your own Google Drive.</p>
          <div>
            <Button variant="outline" className="pointer-coarse:h-11" onClick={() => setConnecting(true)}>
              Set up Google Drive
            </Button>
          </div>
        </>
      )}
      {connected && (
        <>
          <p className="text-sm text-ink-soft">
            A backup is a Longhand file with everything in this book: chapters, drafts, versions, notes and pictures.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              className="pointer-coarse:h-11"
              disabled={busy}
              onClick={() => void send({ kind: "backup", projectId })}
            >
              Back up this book
            </Button>
            {FORMATS.map(({ format, label }) => (
              <Button
                key={format}
                variant="quiet"
                className="pointer-coarse:h-11"
                disabled={busy}
                onClick={() => void send({ kind: "export", projectId, format })}
              >
                Save as {label}
              </Button>
            ))}
          </div>
        </>
      )}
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
          <TransferRow transfer={latest} busy={busy || !connected} onRetry={() => void retry(latest.id)} />
        </ul>
      )}
      {status !== undefined && (
        <ConnectDriveDialog
          open={connecting}
          status={status}
          onClose={() => setConnecting(false)}
          onConnected={(found) => {
            justConnected.current = true;
            setStatus(found);
            setConnecting(false);
          }}
        />
      )}
    </div>
  );
}
