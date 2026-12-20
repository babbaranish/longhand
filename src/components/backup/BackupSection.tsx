"use client";
import { useEffect, useState } from "react";
import { errorMessage } from "@/components/settings/actions";
import { Section } from "@/components/settings/PageFrame";
import { Button, Dialog } from "@/components/ui";
import { api } from "@/lib/api";
import type { DriveFile, DriveStatus } from "@/lib/types";
import { ConnectDriveDialog } from "./ConnectDriveDialog";
import {
  download, getDrive, isConnected, openDriveFile, readableDate, readableSize, sendWaiting, type DriveCheck,
} from "./drive";
import { ImportDialog } from "./ImportDialog";
import { SharingNote } from "./SharingNote";
import { TransferRow } from "./TransferRow";
import { useTransfers } from "./useTransfers";

type Initial = { importId: string } | { file: File };

export function BackupSection() {
  // A new key for every opening, so that the dialog starts with the file it was opened for.
  const [importing, setImporting] = useState<{ key: number; open: boolean; initial?: Initial }>({ key: 0, open: false });
  const [added, setAdded] = useState<string | null>(null);

  const openImport = (initial?: Initial) => {
    setAdded(null);
    setImporting(({ key }) => ({ key: key + 1, open: true, initial }));
  };

  return (
    <Section id="backup" title="Backup">
      <ThisComputer onImport={() => openImport()} />
      {added && (
        <p role="status" className="text-sm">
          {added}
        </p>
      )}
      <GoogleDrive onImport={openImport} />
      <ImportDialog
        key={importing.key}
        open={importing.open}
        initial={importing.initial}
        onClose={() => setImporting((now) => ({ ...now, open: false }))}
        onDone={(projectIds) => {
          setImporting((now) => ({ ...now, open: false }));
          setAdded(`Done. ${projectIds.length === 1 ? "1 book is" : `${projectIds.length} books are`} now on your shelf.`);
        }}
      />
    </Section>
  );
}

function ThisComputer({ onImport }: { onImport: () => void }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function downloadAll() {
    setBusy(true);
    setError(null);
    setNotice("Getting everything ready.");
    try {
      const warning = await sendWaiting();
      const name = await download("/api/library/backup", "All books.longhand");
      setNotice([`Downloaded ${name}.`, warning].filter(Boolean).join(" "));
    } catch (caught) {
      setNotice("");
      setError(errorMessage(caught, "Could not make the file. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3">
      <h3 className="text-sm font-medium">On this computer</h3>
      <p className="text-sm text-ink-soft">
        One Longhand file holds all your books with their drafts, versions, notes, goals and pictures. It is not locked with
        a password, so keep it somewhere safe.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="pointer-coarse:h-11" busy={busy} onClick={() => void downloadAll()}>
          Download everything
        </Button>
        <Button variant="quiet" className="pointer-coarse:h-11" onClick={onImport}>
          Import a Longhand file
        </Button>
      </div>
      <p role="status" className="text-sm text-ink-soft empty:hidden">
        {notice}
      </p>
      <Problem text={error} />
    </div>
  );
}

function GoogleDrive({ onImport }: { onImport: (initial: Initial) => void }) {
  const { transfers, running, busy, error, warning, send, retry } = useTransfers();
  // undefined until the server has answered
  const [status, setStatus] = useState<DriveStatus | null | undefined>(undefined);
  const [check, setCheck] = useState<DriveCheck | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const connected = isConnected(status ?? null);
  const checkedAt = status?.checkedAt;

  // Again after the dialog, which may have made a new script, and after a copy, for the time of the last backup.
  useEffect(() => {
    if (connecting || running) return;
    let current = true;
    getDrive().then(
      (found) => {
        if (!current) return;
        setStatus(found);
        setProblem(null);
      },
      (caught) => current && setProblem(errorMessage(caught, "Could not look up Google Drive. Refresh the page to try again.")),
    );
    return () => {
      current = false;
    };
  }, [connecting, running]);

  // The folder can be renamed or shared at any time, so Google is asked on every visit.
  useEffect(() => {
    if (!connected) return;
    let current = true;
    api<DriveCheck>("/api/drive/check", { method: "POST" }).then(
      (found) => {
        if (!current) return;
        setCheck(found);
        setProblem(null);
      },
      (caught) => current && setProblem(errorMessage(caught, "Could not reach the script.")),
    );
    return () => {
      current = false;
    };
  }, [connected, checkedAt]);

  async function disconnect() {
    setRemoving(true);
    try {
      await api("/api/drive", { method: "DELETE" });
      setStatus(null);
      setCheck(null);
      setProblem(null);
    } catch (caught) {
      setProblem(errorMessage(caught, "Could not disconnect. Try again."));
    } finally {
      setRemoving(false);
      setLeaving(false);
    }
  }

  return (
    <div className="grid gap-3 border-t border-line pt-5">
      <h3 className="text-sm font-medium">Google Drive</h3>
      {status === undefined && !problem && <p className="text-sm text-ink-soft">Looking up your folder.</p>}
      {status !== undefined && !connected && (
        <>
          <p className="text-sm text-ink-soft">
            Save copies in a folder of your own Google Drive, and bring files back from it. Setting it up takes about five
            minutes, once.
          </p>
          <div>
            <Button variant="outline" className="pointer-coarse:h-11" onClick={() => setConnecting(true)}>
              Connect Google Drive
            </Button>
          </div>
        </>
      )}
      {status && connected && (
        <>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-ink-soft">Folder</dt>
            <dd className="min-w-0 break-words">
              <a
                href={`https://drive.google.com/drive/folders/${status.folderId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2"
              >
                {check?.folder ?? "Open in Google Drive"}
                <span className="sr-only"> (new tab)</span>
              </a>
            </dd>
            <dt className="text-ink-soft">Last full backup</dt>
            <dd>{status.lastBackupAt ? readableDate(status.lastBackupAt) : "None yet"}</dd>
          </dl>
          {check && <SharingNote sharing={check.sharing} />}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              className="pointer-coarse:h-11"
              disabled={busy}
              onClick={() => void send({ kind: "backup", projectId: null })}
            >
              Back up everything
            </Button>
          </div>
        </>
      )}
      <Problem text={problem} />
      <Problem text={error} />
      {warning && (
        <p role="status" className="text-sm">
          {warning}
        </p>
      )}
      {transfers.length > 0 && (
        <div className="grid gap-1">
          <h4 className="text-sm text-ink-soft">Latest copies</h4>
          <ul>
            {transfers.slice(0, 5).map((transfer) => (
              <TransferRow
                key={transfer.id}
                transfer={transfer}
                busy={busy || !connected}
                onRetry={() => void retry(transfer.id)}
              />
            ))}
          </ul>
        </div>
      )}
      {connected && (
        <>
          <FolderFiles onImport={onImport} />
          <div className="flex flex-wrap gap-2">
            <Button variant="quiet" size="sm" className="pointer-coarse:h-11" disabled={busy} onClick={() => setConnecting(true)}>
              Change the folder or script
            </Button>
            <Button variant="danger" size="sm" className="pointer-coarse:h-11" disabled={busy} onClick={() => setLeaving(true)}>
              Disconnect
            </Button>
          </div>
        </>
      )}
      <ConnectDriveDialog
        open={connecting}
        onClose={() => setConnecting(false)}
        onConnected={(found) => {
          setStatus(found);
          setConnecting(false);
        }}
      />
      <Dialog
        open={leaving}
        onClose={() => setLeaving(false)}
        title="Disconnect Google Drive?"
        footer={
          <>
            <Button variant="quiet" onClick={() => setLeaving(false)}>
              Cancel
            </Button>
            <Button variant="danger" busy={removing} onClick={() => void disconnect()}>
              Disconnect
            </Button>
          </>
        }
      >
        <p className="text-sm">Your files stay in Google Drive. Longhand forgets the folder and its password for the script.</p>
        <p className="text-sm text-ink-soft">
          To remove the script as well, delete it at script.google.com and remove its access in your Google account.
        </p>
      </Dialog>
    </div>
  );
}

const KINDS: Record<string, string> = { longhand: "Longhand", docx: "Word", md: "Markdown", txt: "Text" };
const kindOf = (name: string) => KINDS[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? "File";

function FolderFiles({ onImport }: { onImport: (initial: Initial) => void }) {
  const [files, setFiles] = useState<DriveFile[] | null>(null);
  const [looking, setLooking] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function look() {
    setLooking(true);
    setError(null);
    try {
      setFiles(await api<DriveFile[]>("/api/drive/files"));
    } catch (caught) {
      setError(errorMessage(caught, "Could not read the folder. Try again."));
    } finally {
      setLooking(false);
    }
  }

  async function openFile(file: DriveFile) {
    setOpening(file.id);
    setError(null);
    try {
      onImport(await openDriveFile(file));
    } catch (caught) {
      setError(errorMessage(caught, "Could not get the file. Try again."));
    } finally {
      setOpening(null);
    }
  }

  return (
    <div className="grid gap-3">
      <div>
        <Button variant="outline" className="pointer-coarse:h-11" busy={looking} onClick={() => void look()}>
          {files ? "Look again" : "Restore or import from the folder"}
        </Button>
      </div>
      <p role="status" className="text-sm text-ink-soft empty:hidden">
        {looking ? "Looking in the folder." : opening ? "Getting the file. A large one can take a few minutes." : ""}
      </p>
      <Problem text={error} />
      {files?.length === 0 && (
        <p className="text-sm text-ink-soft">There are no Longhand, Word, Markdown or text files in this folder.</p>
      )}
      {files && files.length > 0 && (
        <>
          <p className="text-sm text-ink-soft">You see what is in a file before anything is added. Nothing here is overwritten.</p>
          <ul className="max-h-96 overflow-y-auto">
            {files.map((file) => (
              <li key={file.id} className="flex items-start justify-between gap-3 border-b border-line py-3">
                <div className="grid min-w-0 gap-0.5 text-sm">
                  <span className="break-words font-medium">{file.name}</span>
                  <span className="text-ink-soft">
                    {[kindOf(file.name), file.bytes > 0 && readableSize(file.bytes), readableDate(file.modifiedAt)].filter(Boolean).join(", ")}
                  </span>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="pointer-coarse:h-11"
                  busy={opening === file.id}
                  disabled={opening !== null && opening !== file.id}
                  onClick={() => void openFile(file)}
                >
                  Open
                  <span className="sr-only">: {file.name}</span>
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function Problem({ text }: { text: string | null }) {
  return (
    text && (
      <p role="alert" className="text-sm text-danger">
        {text}
      </p>
    )
  );
}
