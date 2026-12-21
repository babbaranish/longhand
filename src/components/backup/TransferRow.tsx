"use client";
import { Check, CircleAlert, CloudUpload } from "lucide-react";
import { Button } from "@/components/ui";
import type { Transfer } from "@/lib/types";
import { readableDate, readableSize, transferText } from "./drive";

const ICON = { running: CloudUpload, done: Check, failed: CircleAlert };

export function TransferRow({
  transfer,
  busy,
  onRetry,
  onRestore,
  restoring,
}: {
  transfer: Transfer;
  busy: boolean;
  onRetry: () => void;
  /** only for a copy that can be brought back from here */
  onRestore?: () => void;
  restoring?: boolean;
}) {
  const { status, bytesTotal, bytesDone, fileName } = transfer;
  const Icon = ICON[status];
  const sending = status === "running" && bytesTotal !== null;

  return (
    <li className="grid gap-2 border-b border-line py-3">
      <div className="flex items-start gap-3">
        <Icon
          aria-hidden="true"
          size={16}
          strokeWidth={1.75}
          className={`mt-0.5 shrink-0 ${status === "failed" ? "text-danger" : status === "done" ? "text-green" : "text-ink-soft"}`}
        />
        <div className="grid min-w-0 flex-1 gap-0.5 text-sm">
          <span className="break-words font-medium">{fileName}</span>
          {/* The numbers stay out of the announced part, or every one of them would be read aloud. */}
          <span role="status" className={status === "failed" ? "text-danger" : "text-ink-soft"}>
            {transferText(transfer)}
          </span>
          <span className="text-ink-soft">
            {transfer.auto && "Automatic, "}
            {sending ? `${readableSize(bytesDone)} of ${readableSize(bytesTotal)}` : readableDate(transfer.finishedAt ?? transfer.createdAt)}
          </span>
        </div>
        {status === "failed" && (
          <Button variant="outline" size="sm" className="pointer-coarse:h-11" disabled={busy} onClick={onRetry}>
            Retry
            <span className="sr-only">: {fileName}</span>
          </Button>
        )}
        {status === "done" && onRestore && (
          <Button variant="outline" size="sm" className="pointer-coarse:h-11" busy={restoring} disabled={busy} onClick={onRestore}>
            Restore
            <span className="sr-only">: {fileName}</span>
          </Button>
        )}
      </div>
      {status === "running" && (
        <progress
          aria-label={`Progress of ${fileName}`}
          className="h-1.5 w-full appearance-none bg-line [&::-moz-progress-bar]:bg-green [&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:bg-green"
          max={bytesTotal ?? undefined}
          value={bytesTotal === null ? undefined : bytesDone}
        />
      )}
    </li>
  );
}
