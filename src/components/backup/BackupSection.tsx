"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { errorMessage } from "@/components/settings/actions";
import { Section } from "@/components/settings/PageFrame";
import type { SavePreferences } from "@/components/settings/usePreferences";
import { Button, Dialog } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import type { AutoBackupHours, DriveFile, DriveStatus, Preferences, Project, Transfer } from "@/lib/types";
import { AutoBackupSelect, ConnectDriveDialog, openSetup, type Setup, type SetupMode } from "./ConnectDriveDialog";
import {
  download, downloadIsOld, fileOf, getDrive, isConnected, lastDownload, nextBackupText, openDriveFile, readableDate,
  readableSize, rememberDownload, sendWaiting, setAutoBackup, type DriveCheck,
} from "./drive";
import { FolderBackup } from "./FolderBackup";
import { ImportDialog } from "./ImportDialog";
import { SharingNote } from "./SharingNote";
import { TransferRow } from "./TransferRow";
import { useTransfers } from "./useTransfers";

type Initial = { importId: string } | { file: File };
/** `script`: something the writer may be able to put right in the script. */
interface Trouble {
  text: string;
  script: boolean;
}

// The server answers "conflict" for whatever is wrong with the script or its folder.
const troubleOf = (caught: unknown, fallback: string): Trouble => ({
  text: errorMessage(caught, fallback),
  script: caught instanceof ApiError && caught.code === "conflict",
});

export function BackupSection({ prefs, save }: { prefs: Preferences; save: SavePreferences }) {
  // A new key for every opening, so that the dialog starts with the file it was opened for.
  const [importing, setImporting] = useState<{ key: number; open: boolean; initial?: Initial }>({ key: 0, open: false });
  const [added, setAdded] = useState<string | null>(null);

  const openImport = (initial?: Initial) => {
    setAdded(null);
    setImporting(({ key }) => ({ key: key + 1, open: true, initial }));
  };

  return (
    <Section id="backup" title="Backup">
      <ThisDevice onImport={() => openImport()} />
      {added && (
        <p role="status" className="text-sm">
          {added}
        </p>
      )}
      <FolderBackup prefs={prefs} save={save} />
      <GoogleDrive onImport={openImport} />
      <ImportDialog
        key={importing.key}
        open={importing.open}
        initial={importing.initial}
        onClose={() => setImporting((now) => ({ ...now, open: false }))}
        onDone={(projectIds: string[], summary?: string) => {
          setImporting((now) => ({ ...now, open: false }));
          setAdded(summary ?? `Done. ${projectIds.length === 1 ? "1 book is" : `${projectIds.length} books are`} now on your shelf.`);
        }}
      />
    </Section>
  );
}

const never = () => () => {};

function ThisDevice({ onImport }: { onImport: () => void }) {
  // Read again on every render, so also after a download. undefined on the server.
  const last = useSyncExternalStore(never, lastDownload, () => undefined);
  const old = last !== undefined && downloadIsOld(last);
  const [hasBooks, setHasBooks] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!old) return;
    // Without an answer there is no reminder, which is no loss.
    api<Project[]>("/api/projects?view=all").then((books) => setHasBooks(books.some((book) => !book.deletedAt)), () => {});
  }, [old]);

  async function downloadAll() {
    setBusy(true);
    setError(null);
    setNotice("Getting everything ready.");
    try {
      const warning = await sendWaiting();
      const name = await download("/api/library/backup", "All books.longhand");
      rememberDownload();
      setNotice([`Downloaded ${name}. To bring it back, press “Restore from a file” below.`, warning].filter(Boolean).join(" "));
    } catch (caught) {
      setNotice("");
      setError(errorMessage(caught, "Could not make the file. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3">
      <h3 className="text-sm font-medium">On this device</h3>
      <p className="text-sm text-ink-soft">
        One Longhand file holds all your books with their drafts, versions, notes, goals and pictures. It is not locked with
        a password, so keep it somewhere safe.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="pointer-coarse:h-11" busy={busy} onClick={() => void downloadAll()}>
          Download everything
        </Button>
      </div>
      <p role="status" className="text-sm text-ink-soft empty:hidden">
        {notice}
      </p>
      <Problem text={error} />
      {last && <p className="text-sm text-ink-soft">Last downloaded in this browser: {readableDate(last)}</p>}
      {old && hasBooks && (
        <p className="text-sm text-ink-soft">
          {last ? "That is more than 30 days ago." : "You have not downloaded your books in this browser yet."} A fresh copy
          keeps your writing safe if your computer breaks.
        </p>
      )}
      <h4 className="mt-2 text-sm font-medium">Restore from a backup</h4>
      <p className="text-sm text-ink-soft">You see what is in it first. Nothing you have now is erased.</p>
      <div>
        <Button variant="outline" className="pointer-coarse:h-11" onClick={onImport}>
          Restore from a file
        </Button>
      </div>
    </div>
  );
}

function GoogleDrive({ onImport }: { onImport: (initial: Initial) => void }) {
  const { transfers, running, busy, error, warning, send, retry } = useTransfers();
  // undefined until the server has answered
  const [status, setStatus] = useState<DriveStatus | null | undefined>(undefined);
  const [check, setCheck] = useState<DriveCheck | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [checkProblem, setCheckProblem] = useState<Trouble | null>(null);
  const [setup, setSetup] = useState<Setup>({ key: 0, mode: "connect", open: false, stale: true });
  const [leaving, setLeaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const connected = isConnected(status ?? null);
  const checkedAt = status?.checkedAt;
  const connecting = setup.open;
  const connect = (mode: SetupMode) => setSetup((now) => openSetup(now, mode));
  const restore = useOpenFile(onImport);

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
        setCheckProblem(null);
      },
      (caught) => current && setCheckProblem(troubleOf(caught, "Could not reach the script.")),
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
      setCheckProblem(null);
      setProblem(null);
      setSetup((now) => ({ ...now, stale: true }));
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
            Save copies in a folder of your own Google Drive, also automatically, and bring files back from it. Setting it up takes about five
            minutes, once.
          </p>
          <div>
            <Button variant="outline" className="pointer-coarse:h-11" onClick={() => connect("connect")}>
              Connect Google Drive
            </Button>
          </div>
        </>
      )}
      {status && connected && (
        <>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            {check?.account && (
              <>
                <dt className="text-ink-soft">Google account</dt>
                <dd className="min-w-0 break-words">{check.account}</dd>
              </>
            )}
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
          {checkProblem && <Problem text={checkProblem.text} onFix={checkProblem.script ? () => connect("script") : undefined} />}
          {check && <SharingNote sharing={check.sharing} />}
          <AutoBackup status={status} onSaved={setStatus} />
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
          <Opening {...restore} onFix={() => connect("script")} />
          <ul>
            {transfers.slice(0, 5).map((transfer) => (
              <TransferRow
                key={transfer.id}
                transfer={transfer}
                busy={busy || !connected}
                onRetry={() => void retry(transfer.id)}
                restoring={restore.opening === transfer.id}
                onRestore={
                  connected && transfer.kind === "backup" && transfer.projectId === null
                    ? () => void restore.open(transfer.id, () => findCopy(transfer))
                    : undefined
                }
              />
            ))}
          </ul>
        </div>
      )}
      {connected && (
        <>
          <FolderFiles key={status?.folderId} onImport={onImport} onFix={() => connect("script")} />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" className="pointer-coarse:h-11" disabled={busy} onClick={() => connect("account")}>
              Use another Google account
            </Button>
            <Button variant="quiet" size="sm" className="pointer-coarse:h-11" disabled={busy} onClick={() => connect("change")}>
              Change the folder or script
            </Button>
            <Button variant="danger" size="sm" className="pointer-coarse:h-11" disabled={busy} onClick={() => setLeaving(true)}>
              Disconnect
            </Button>
          </div>
        </>
      )}
      <ConnectDriveDialog
        key={setup.key}
        open={setup.open}
        mode={setup.mode}
        status={status ?? null}
        onClose={() => setSetup((now) => ({ ...now, open: false }))}
        onConnected={(found, checked) => {
          setStatus(found);
          setCheck(checked);
          setCheckProblem(null);
          setSetup((now) => ({ ...now, open: false, stale: true }));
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
        <p className="text-sm">Your files stay in Google Drive. Longhand forgets the folder and its password for the script, and automatic backup stops.</p>
        <p className="text-sm text-ink-soft">
          To remove the script as well, delete it at script.google.com and remove its access in your Google account.
        </p>
      </Dialog>
    </div>
  );
}

/** Saves a choice at once. One made while another is on its way is sent after it, so the last one counts. */
function AutoBackup({ status, onSaved }: { status: DriveStatus; onSaved: (status: DriveStatus) => void }) {
  // undefined when nothing is on its way
  const [picked, setPicked] = useState<AutoBackupHours | null | undefined>(undefined);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wanted = useRef<AutoBackupHours | null>(null);

  async function choose(autoHours: AutoBackupHours | null) {
    wanted.current = autoHours;
    setPicked(autoHours);
    if (picked !== undefined) return;
    setSaved(false);
    setError(null);
    try {
      let sent: AutoBackupHours | null;
      do {
        sent = wanted.current;
        onSaved(await setAutoBackup(sent));
      } while (sent !== wanted.current);
      setSaved(true);
    } catch (caught) {
      setError(errorMessage(caught, "Could not save that. Try again."));
    } finally {
      setPicked(undefined);
    }
  }

  return (
    <div className="grid gap-2">
      <AutoBackupSelect
        value={picked === undefined ? status.autoHours : picked}
        onChange={(autoHours) => void choose(autoHours)}
        error={error ?? undefined}
      />
      <p role="status" className="text-sm empty:hidden">
        {picked === undefined ? [saved && "Saved.", nextBackupText(status)].filter(Boolean).join(" ") : "Saving."}
      </p>
    </div>
  );
}

async function findCopy(transfer: Transfer): Promise<DriveFile> {
  const file = fileOf(transfer, await api<DriveFile[]>("/api/drive/files"));
  if (!file) throw new Error(`“${transfer.fileName}” is not in this folder any more.`);
  return file;
}

/** Gets one file from the folder and hands it to the import dialog. */
function useOpenFile(onImport: (initial: Initial) => void) {
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<Trouble | null>(null);

  async function open(id: string, find: () => DriveFile | Promise<DriveFile>) {
    setOpening(id);
    setError(null);
    try {
      onImport(await openDriveFile(await find()));
    } catch (caught) {
      setError(troubleOf(caught, "Could not get the file. Try again."));
    } finally {
      setOpening(null);
    }
  }

  return { opening, error, open };
}

function Opening({ opening, error, onFix }: { opening: string | null; error: Trouble | null; onFix: () => void }) {
  return (
    <>
      <p role="status" className="text-sm text-ink-soft empty:hidden">
        {opening && "Getting the file. A large one can take a few minutes."}
      </p>
      {error && <Problem text={error.text} onFix={error.script ? onFix : undefined} />}
    </>
  );
}

const KINDS: Record<string, string> = { longhand: "Longhand", docx: "Word", md: "Markdown", txt: "Text" };
const kindOf = (name: string) => KINDS[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? "File";

function FolderFiles({ onImport, onFix }: { onImport: (initial: Initial) => void; onFix: () => void }) {
  const [files, setFiles] = useState<DriveFile[] | null>(null);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<Trouble | null>(null);
  const { opening, open, error: openError } = useOpenFile(onImport);

  async function look() {
    setLooking(true);
    setError(null);
    try {
      setFiles(await api<DriveFile[]>("/api/drive/files"));
    } catch (caught) {
      setError(troubleOf(caught, "Could not read the folder. Try again."));
    } finally {
      setLooking(false);
    }
  }

  return (
    <div className="grid gap-3">
      <div>
        <Button variant="outline" className="pointer-coarse:h-11" busy={looking} onClick={() => void look()}>
          {files ? "Look again" : "Restore from Google Drive"}
        </Button>
      </div>
      <p role="status" className="text-sm text-ink-soft empty:hidden">
        {looking && "Looking in the folder."}
      </p>
      {error && <Problem text={error.text} onFix={error.script ? onFix : undefined} />}
      <Opening opening={opening} error={openError} onFix={onFix} />
      {files?.length === 0 && (
        <p className="text-sm text-ink-soft">There are no Longhand, Word, Markdown or text files in this folder.</p>
      )}
      {files && files.length > 0 && (
        <>
          <p className="text-sm text-ink-soft">You see what is in a file before anything is added. Nothing here is overwritten.</p>
          <ul aria-label="Restore from Google Drive" className="max-h-96 overflow-y-auto">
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
                  onClick={() => void open(file.id, () => file)}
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

function Problem({ text, onFix }: { text: string | null; onFix?: () => void }) {
  return (
    text && (
      <>
        <p role="alert" className="text-sm text-danger">
          {text}
        </p>
        {onFix && (
          <div>
            <Button variant="outline" size="sm" className="pointer-coarse:h-11" onClick={onFix}>
              Set up the script again
            </Button>
          </div>
        )}
      </>
    )
  );
}
