"use client";

import { useEffect, useRef, useState } from "react";
import { PasswordField } from "@/components/auth/PasswordField";
import { passwordForm } from "@/components/auth/schemas";
import { Button, Dialog, useFieldErrors } from "@/components/ui";
import { CodeError, onConfirmNeeded, signIn, signInWithPassword } from "@/lib/auth-client";
import { errorMessage } from "./actions";

function ConfirmForm({ onDone }: { onDone(confirmed: boolean): void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"password" | "passkey" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { errors, formProps, refuse } = useFieldErrors(passwordForm, { password });

  async function confirm(method: "password" | "passkey") {
    if (busy) return;
    setBusy(method);
    setError(null);
    try {
      await (method === "password" ? signInWithPassword(password) : signIn());
      onDone(true);
    } catch (caught) {
      setBusy(null);
      if (caught instanceof CodeError && method === "password") refuse("password", caught.message);
      else setError(errorMessage(caught, "Could not confirm it's you. Try again."));
    }
  }

  return (
    <form {...formProps(() => void confirm("password"))} className="grid gap-4">
      <p className="text-sm text-ink-soft">You signed in a while ago. Enter your password to make this change.</p>
      <PasswordField value={password} onChange={setPassword} error={errors.password} autoFocus />
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="quiet" onClick={() => onDone(false)}>
          Cancel
        </Button>
        <Button variant="quiet" busy={busy === "passkey"} onClick={() => void confirm("passkey")}>
          Use a passkey
        </Button>
        <Button type="submit" busy={busy === "password"}>
          Confirm
        </Button>
      </div>
    </form>
  );
}

/** Asks for the password when a change needs a recent sign-in. Must be on the page for that to work. */
export function ConfirmItsYou() {
  const [open, setOpen] = useState(false);
  const answer = useRef<((confirmed: boolean) => void) | null>(null);

  function done(confirmed: boolean) {
    answer.current?.(confirmed);
    answer.current = null;
    setOpen(false);
  }

  useEffect(() => {
    const stop = onConfirmNeeded(
      () =>
        new Promise((resolve) => {
          answer.current?.(false);
          answer.current = resolve;
          setOpen(true);
        }),
    );
    return () => {
      stop();
      answer.current?.(false);
    };
  }, []);

  return (
    <Dialog open={open} onClose={() => done(false)} title="Confirm it's you">
      {open && <ConfirmForm onDone={done} />}
    </Dialog>
  );
}
