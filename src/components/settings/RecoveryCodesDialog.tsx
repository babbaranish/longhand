"use client";
import { useEffect, useId, useRef, useState } from "react";
import { RecoveryCodes } from "@/components/auth/RecoveryCodes";
import { Button } from "@/components/ui";
import { regenerateRecoveryCodes } from "@/lib/auth-client";
import { errorMessage } from "./actions";

/**
 * Makes new codes. Once they are shown they can be read only now, so Escape and a click outside do not close the
 * dialog. Closing needs the "I have saved these" step.
 */
export function RecoveryCodesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  // Chrome can close a dialog on a second Escape even after cancel was prevented, so the browser is told not to.
  useEffect(() => {
    ref.current?.setAttribute("closedby", codes ? "none" : "closerequest");
  }, [codes]);

  async function make() {
    setBusy(true);
    setError(null);
    try {
      setCodes(await regenerateRecoveryCodes());
    } catch (caught) {
      // Nothing changes on a failure or a cancelled prompt, so the old codes stay in force.
      setError(errorMessage(caught, "Could not make new codes. Try again."));
    } finally {
      setBusy(false);
    }
  }

  function close() {
    setCodes(null);
    setError(null);
    onClose();
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // The browser closes a dialog on Escape by default. Keep it open while the codes are shown.
      onCancel={(event) => {
        if (codes) event.preventDefault();
      }}
      // Browsers without closedby can still close it, so a dialog that closes while codes show is reopened.
      onClose={() => (codes ? ref.current?.showModal() : close())}
      onClick={(event) => {
        if (event.target === event.currentTarget && !codes) onClose();
      }}
      className="m-auto max-h-[85dvh] w-full max-w-[30rem] overflow-y-auto rounded-md border border-line bg-raised p-0 text-ink shadow-float backdrop:bg-(--scrim)"
    >
      <div className="grid gap-4 p-5">
        <h2 id={titleId} className="text-base font-semibold">
          Make new recovery codes
        </h2>
        {codes ? (
          <div data-print>
            <RecoveryCodes codes={codes} onDone={close} />
          </div>
        ) : (
          <>
            <p className="text-sm text-ink-soft">
              Your current recovery codes will stop working as soon as you make new ones.
            </p>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="quiet" onClick={onClose}>
                Cancel
              </Button>
              <Button busy={busy} onClick={() => void make()}>
                Make new codes
              </Button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
