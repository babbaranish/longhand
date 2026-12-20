"use client";
import { Check, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { errorMessage } from "@/components/settings/actions";
import { Button, Dialog, Field, Input, Textarea } from "@/components/ui";
import { api } from "@/lib/api";
import type { DriveStatus } from "@/lib/types";
import { getDrive, type DriveCheck } from "./drive";
import { SharingNote } from "./SharingNote";

const STEPS = ["Choose the folder", "Add the script", "Connect"];
const FORM = "connect-drive";

const save = (body: { folder: string; scriptUrl?: string }) =>
  // api() has no PUT in its list of methods, but passes on whatever it is given.
  api<DriveStatus & { check?: DriveCheck }>("/api/drive", { method: "PUT", body });

/**
 * Sets up the writer's own script in three steps. Keep it mounted while closed: that is what keeps the typed text and
 * the step. The script holds a password, so it is only ever in memory. `onConnected` comes after the writer has seen
 * who can open the folder, and the parent then closes the dialog.
 */
export function ConnectDriveDialog({
  open,
  onClose,
  onConnected,
}: {
  open: boolean;
  onClose: () => void;
  onConnected: (status: DriveStatus) => void;
}) {
  const [step, setStep] = useState(0);
  const [folder, setFolder] = useState("");
  const [address, setAddress] = useState("");
  const [script, setScript] = useState<string | null>(null);
  const [copied, setCopied] = useState<"no" | "yes" | "by hand">("no");
  const [connected, setConnected] = useState<{ status: DriveStatus; check: DriveCheck } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const field = useRef<HTMLInputElement>(null);

  // Fills in what was set up before, unless the writer has typed something already.
  useEffect(() => {
    if (!open) return;
    let current = true;
    getDrive().then(
      (status) => {
        if (!current || !status) return;
        setFolder((typed) => typed || `https://drive.google.com/drive/folders/${status.folderId}`);
        setAddress((typed) => typed || (status.scriptUrl ?? ""));
      },
      () => {}, // The steps work without it.
    );
    return () => {
      current = false;
    };
  }, [open]);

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
      // Asked for once only: each new one has a new password, and the one copied before would stop working.
      const text = script ?? (await api<{ script: string }>("/api/drive/script")).script;
      setScript(text);
      const worked = await navigator.clipboard.writeText(text).then(
        () => true,
        () => false,
      );
      setCopied(worked ? "yes" : "by hand");
    }, "Could not make the script. Try again.");

  function close() {
    if (connected) {
      setConnected(null);
      setStep(0);
      forgetScript();
    }
    setError(null);
    onClose();
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Connect Google Drive"
      footer={
        connected ? (
          <Button onClick={() => onConnected(connected.status)}>Done</Button>
        ) : (
          <>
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
          <p className="text-ink-soft">Longhand can now save copies in this folder.</p>
          <SharingNote sharing={connected.check.sharing} />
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
              <ol className="grid list-decimal gap-2 pl-5">
                <li>In the new tab, delete what is there, paste the script and save it.</li>
                <li>
                  Next to <b>Services</b>, press +, choose <b>Drive API</b>, then press <b>Add</b>.
                </li>
                <li>
                  Press <b>Deploy</b>, then <b>New deployment</b>. Next to “Select type”, press the gear and choose <b>Web app</b>.
                </li>
                <li>
                  Set “Execute as” to <b>Me</b> and “Who has access” to <b>Anyone</b>. Press <b>Deploy</b>.
                </li>
                <li>Approve the access Google asks for.</li>
                <li>
                  Copy the <b>Web app</b> URL it shows. You need it in the next step.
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
              <More title="I already have this script">
                <p>
                  Paste the new one over it and save. Then press <b>Deploy</b>, <b>Manage deployments</b>, the pencil, choose{" "}
                  <b>New version</b> and press <b>Deploy</b>. The address stays the same.
                </p>
                <p>Each script Longhand makes has a new password, so one you copied on an earlier visit stops working.</p>
              </More>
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

function More({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details>
      <summary className="cursor-pointer py-1 font-medium max-md:py-3 pointer-coarse:py-3">{title}</summary>
      <div className="grid gap-2 pb-1 text-ink-soft">{children}</div>
    </details>
  );
}
