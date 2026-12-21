"use client";
import { Check, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { errorMessage } from "@/components/settings/actions";
import { Button, Dialog, Field, Input, Select, Textarea } from "@/components/ui";
import { api } from "@/lib/api";
import { AUTO_BACKUP_HOURS, type AutoBackupHours, type DriveStatus } from "@/lib/types";
import { firstAutoHours, setAutoBackup, type DriveCheck } from "./drive";
import { SharingNote } from "./SharingNote";

const STEPS = ["Choose the folder", "Add the script", "Connect"];
const FORM = "connect-drive";

const save = (body: { folder: string; scriptUrl?: string }) =>
  // api() has no PUT in its list of methods, but passes on whatever it is given.
  api<DriveStatus & { check?: DriveCheck }>("/api/drive", { method: "PUT", body });

/** "account" starts empty, for another Google account. "script" starts at the second step, to deploy the script again. */
export type SetupMode = "connect" | "change" | "account" | "script";

export interface Setup {
  /** the dialog's key: a new one starts it over */
  key: number;
  mode: SetupMode;
  open: boolean;
  /** what the dialog holds belongs to a connection that was replaced or removed */
  stale: boolean;
}

/** Closing halfway and coming back keeps what was typed. Anything else starts over, with nothing of the old account. */
export const openSetup = (now: Setup, mode: SetupMode): Setup => ({
  key: now.stale || now.mode !== mode ? now.key + 1 : now.key,
  mode,
  open: true,
  stale: false,
});

/**
 * Sets up the writer's own script in three steps. Keep it mounted while closed: that is what keeps the typed text and
 * the step. The script holds a password, so it is only ever in memory. `status` is what was set up before, read once.
 * `onConnected` comes after the writer has seen who can open the folder, and the parent then closes the dialog.
 */
export function ConnectDriveDialog({
  open,
  mode = "connect",
  status: before,
  onClose,
  onConnected,
}: {
  open: boolean;
  mode?: SetupMode;
  status: DriveStatus | null;
  onClose: () => void;
  onConnected: (status: DriveStatus, check: DriveCheck) => void;
}) {
  const known = mode === "account" ? null : before;
  const [step, setStep] = useState(mode === "script" ? 1 : 0);
  const [folder, setFolder] = useState(known ? `https://drive.google.com/drive/folders/${known.folderId}` : "");
  const [address, setAddress] = useState(known?.scriptUrl ?? "");
  const [autoHours, setAutoHours] = useState<AutoBackupHours | null>(24);
  const [script, setScript] = useState<string | null>(null);
  const [copied, setCopied] = useState<"no" | "yes" | "by hand">("no");
  const [connected, setConnected] = useState<{ status: DriveStatus; check: DriveCheck } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const field = useRef<HTMLInputElement>(null);

  // The button that was pressed is gone after a step, so focus goes to the new step's heading.
  useEffect(() => {
    if (moved.current) heading.current?.focus();
    moved.current = false;
  }, [step, connected]);

  function go(to: number) {
    moved.current = true;
    setError(null);
    setStep(to);
  }

  function fail(message: string) {
    // Drawn first, so a screen reader that follows the focus finds the message.
    flushSync(() => setError(message));
    field.current?.focus();
  }

  async function attempt(act: () => Promise<void>, fallback: string) {
    setBusy(true);
    setError(null);
    try {
      await act();
    } catch (caught) {
      fail(errorMessage(caught, fallback));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (step === 0 && !folder.trim()) {
      fail("Paste the link to the folder first.");
    } else if (step === 2 && !address.trim()) {
      fail("Paste the Web app URL first.");
    } else if (step === 0) {
      void attempt(async () => {
        const { folderId } = await save({ folder });
        // A script that was copied for another folder would save to that one.
        if (script && !script.includes(`"${folderId}"`)) forgetScript();
        go(1);
      }, "Could not store the folder. Try again.");
    } else if (step === 1) {
      go(2);
    } else {
      void attempt(async () => {
        const { check, ...status } = await save({ folder, scriptUrl: address });
        if (!check) throw new Error("The script did not answer. Try again.");
        moved.current = true;
        setAutoHours(firstAutoHours(before, status));
        setConnected({ status, check });
      }, "Could not reach the script. Try again.");
    }
  }

  function forgetScript() {
    setScript(null);
    setCopied("no");
  }

  const copyScript = () =>
    attempt(async () => {
      // The script is made for the folder that was stored last, which can be one from a change that was never finished.
      if (!script) await save({ folder });
      // Asked for once only: each new one has a new password, and the one copied before would stop working.
      const text = script ?? (await api<{ script: string }>("/api/drive/script")).script;
      setScript(text);
      const worked = await navigator.clipboard.writeText(text).then(
        () => true,
        () => false,
      );
      setCopied(worked ? "yes" : "by hand");
    }, "Could not make the script. Try again.");

  const finish = (now: { status: DriveStatus; check: DriveCheck }) =>
    attempt(async () => {
      const status = autoHours === now.status.autoHours ? now.status : await setAutoBackup(autoHours);
      onConnected(status, now.check);
    }, "Could not save that. Try again.");

  function close() {
    // Also comes after the parent has closed it.
    if (!open) return;
    setError(null);
    if (connected) onConnected(connected.status, connected.check);
    else onClose();
  }

  const again = (
    <More title="I already have this script" open={mode === "script"}>
      <p>
        Open it at{" "}
        <a href="https://script.google.com" target="_blank" rel="noopener noreferrer" className="inline-flex items-center underline underline-offset-2 touch:min-h-11">
          script.google.com
          <span className="sr-only"> (new tab)</span>
        </a>
        , paste the new one over it and save. Then press <b>Deploy</b>, <b>Manage deployments</b>, the pencil, choose{" "}
        <b>New version</b> and press <b>Deploy</b>. Allow everything Google asks for. The address stays the same.
      </p>
      <p>
        If saving is still not allowed, choose <b>allowAccess</b> in the list next to <b>Debug</b>, press <b>Run</b> and
        allow everything.
      </p>
      <p>Each script Longhand makes has a new password, so one you copied on an earlier visit stops working.</p>
    </More>
  );

  return (
    <Dialog
      open={open}
      onClose={close}
      title={mode === "account" ? "Use another Google account" : "Connect Google Drive"}
      footer={
        connected ? (
          <>
            {error && (
              <Button variant="quiet" onClick={close}>
                Close
              </Button>
            )}
            <Button busy={busy} onClick={() => void finish(connected)}>
              Done
            </Button>
          </>
        ) : (
          <>
            <Button variant="quiet" disabled={busy} onClick={close}>
              Cancel
            </Button>
            {step > 0 && (
              <Button variant="quiet" disabled={busy} onClick={() => go(step - 1)}>
                Back
              </Button>
            )}
            <Button type="submit" form={FORM} busy={busy}>
              {step < 2 ? "Next" : busy ? "Checking" : "Check"}
            </Button>
          </>
        )
      }
    >
      {connected ? (
        <div className="grid gap-4 text-sm">
          <h3 ref={heading} tabIndex={-1} className="flex items-center gap-2 font-medium">
            <Check aria-hidden="true" size={16} strokeWidth={2} className="shrink-0 text-green" />
            <span className="min-w-0 break-words">Connected to “{connected.check.folder}”</span>
          </h3>
          <p className="break-words text-ink-soft">
            Longhand can now save copies in this folder{connected.check.account && ` of ${connected.check.account}`}.
          </p>
          <SharingNote sharing={connected.check.sharing} />
          <AutoBackupSelect value={autoHours} onChange={setAutoHours} error={error ?? undefined} />
        </div>
      ) : (
        <form id={FORM} onSubmit={submit} noValidate className="grid gap-4 text-sm">
          <div className="grid gap-1">
            <p className="text-ink-soft">
              Step {step + 1} of {STEPS.length}
            </p>
            <h3 ref={heading} tabIndex={-1} className="font-medium">
              {STEPS[step]}
            </h3>
          </div>

          {step === 0 && mode === "account" && (
            <div className="grid gap-2">
              <ol className="grid list-decimal gap-2 pl-5">
                <li>In another tab, sign in to Google with the other account.</li>
                <li>Make a folder there for your backups.</li>
                <li>Paste the link to that folder below. The next step makes a new script, because each account needs its own.</li>
              </ol>
              <p className="text-ink-soft">
                Your present connection keeps working until the new one does. The files you have saved stay where they are.
              </p>
            </div>
          )}
          {step === 0 && (
            <Field
              label="Link to the folder"
              required
              hint="Open the folder in Google Drive and copy the address from your browser. A private folder works, and is best."
              error={error ?? undefined}
            >
              <Input
                ref={field}
                type="url"
                autoComplete="off"
                placeholder="https://drive.google.com/drive/folders/…"
                value={folder}
                onChange={(event) => setFolder(event.target.value)}
              />
            </Field>
          )}

          {step === 1 && (
            <>
              <p>A small script in your own Google account saves the files. Longhand never gets your Google password.</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" busy={busy} className="pointer-coarse:h-11" onClick={() => void copyScript()}>
                  {copied === "yes" ? "Copy again" : "Copy script"}
                </Button>
                <a
                  href="https://script.new"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-9 items-center gap-2 rounded-sm border border-line-strong px-3.5 font-medium hover:bg-ink/8 max-md:h-11 pointer-coarse:h-11"
                >
                  Open Google Apps Script
                  <ExternalLink aria-hidden="true" size={16} strokeWidth={1.75} />
                  <span className="sr-only">(new tab)</span>
                </a>
              </div>
              <p role="status" className="text-ink-soft empty:hidden">
                {copied === "yes" ? "Copied. " : ""}
                {copied === "by hand" ? "Your browser did not allow copying. Select all of the text below and copy it." : ""}
              </p>
              {copied === "by hand" && script && (
                <Textarea
                  readOnly
                  aria-label="The script"
                  className="field-sizing-fixed h-32 resize-y overflow-y-auto font-mono"
                  value={script}
                  onFocus={(event) => event.target.select()}
                />
              )}
              {error && (
                <p role="alert" className="text-danger">
                  {error}
                </p>
              )}
              {mode === "script" && again}
              <p className="font-medium">{mode === "script" ? "To make a new script instead" : "In the new tab"}</p>
              <ol className="grid list-decimal gap-2 pl-5">
                <li>Check at the top right that this is the account with your folder.</li>
                <li>Delete the few lines of code that are there.</li>
                <li>Paste the script you copied here.</li>
                <li>Press the disk above the code to save it.</li>
                <li>
                  On the left, press the + next to <b>Services</b>.
                </li>
                <li>
                  Choose <b>Drive API</b> and press <b>Add</b>.
                </li>
                <li>
                  At the top right, press <b>Deploy</b>, then <b>New deployment</b>.
                </li>
                <li>
                  Press the gear next to <b>Select type</b> and choose <b>Web app</b>.
                </li>
                <li>
                  Under <b>Execute as</b>, choose <b>Me</b>.
                </li>
                <li>
                  Under <b>Who has access</b>, choose <b>Anyone</b>.
                </li>
                <li>
                  Press <b>Deploy</b>, and allow everything Google asks for. If it shows boxes, tick them all.
                </li>
                <li>
                  Copy the URL under <b>Web app</b>. You need it in the next step.
                </li>
              </ol>
              <More title="Google shows a warning. Is that right?">
                <p>
                  Yes. Google warns about every script it has not reviewed, also your own. Press <b>Advanced</b>, then the
                  link that goes to your project.
                </p>
                <p>
                  Google asks for access to your whole Drive, because it has no smaller permission for a folder you already
                  have. The script is yours and runs in your account. It only lists and reads files in this one folder and
                  adds new ones. It cannot change or delete any.
                </p>
                <p>“Anyone” means that Longhand can reach the script without signing in. Without the password inside the script, it does nothing.</p>
              </More>
              {mode !== "script" && again}
            </>
          )}

          {step === 2 && (
            <>
              <p>
                Paste the <b>Web app</b> URL that Google showed after you deployed the script. It looks like this:
                <span className="mt-1 block break-all text-ink-soft">https://script.google.com/macros/s/AKfy…/exec</span>
              </p>
              <Field
                label="Web app URL"
                required
                hint="Lost it? In the script, press Deploy, then Manage deployments."
                error={error ?? undefined}
              >
                <Input ref={field} type="url" autoComplete="off" value={address} onChange={(event) => setAddress(event.target.value)} />
              </Field>
            </>
          )}
        </form>
      )}
    </Dialog>
  );
}

const AUTO_LABEL: Record<AutoBackupHours, string> = {
  6: "Every 6 hours", 12: "Every 12 hours", 24: "Once a day", 168: "Once a week",
};

export function AutoBackupSelect({
  value,
  onChange,
  error,
}: {
  value: AutoBackupHours | null;
  onChange: (value: AutoBackupHours | null) => void;
  error?: string;
}) {
  return (
    <Field
      label="Automatic backup"
      hint="Runs while Longhand is running on your computer, catches up afterwards, and skips a backup when nothing has changed. Longhand never deletes old copies. You can do that in Google Drive."
      error={error}
    >
      <Select
        value={value ?? ""}
        onChange={(event) => onChange(AUTO_BACKUP_HOURS.find((hours) => String(hours) === event.target.value) ?? null)}
      >
        <option value="">Off</option>
        {AUTO_BACKUP_HOURS.map((hours) => (
          <option key={hours} value={hours}>
            {AUTO_LABEL[hours]}
          </option>
        ))}
      </Select>
    </Field>
  );
}

function More({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open}>
      <summary className="cursor-pointer py-1 font-medium max-md:py-3 pointer-coarse:py-3">{title}</summary>
      <div className="grid gap-2 pb-1 text-ink-soft">{children}</div>
    </details>
  );
}
