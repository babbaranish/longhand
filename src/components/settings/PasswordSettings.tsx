"use client";

import { useEffect, useRef, useState } from "react";
import { PasswordField } from "@/components/auth/PasswordField";
import { newPasswordForm } from "@/components/auth/schemas";
import { Button, useFieldErrors } from "@/components/ui";
import { setPassword as savePassword } from "@/lib/auth-client";
import { errorMessage } from "./actions";

function PasswordForm({ onSaved, onCancel }: { onSaved(): void; onCancel(): void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { errors, formProps } = useFieldErrors(newPasswordForm, { password });

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await savePassword(password);
      onSaved();
    } catch (caught) {
      setError(errorMessage(caught, "Could not save the password. Try again."));
      setBusy(false);
    }
  }

  return (
    <form {...formProps(() => void save())} className="grid gap-3">
      <PasswordField label="New password" value={password} onChange={setPassword} error={errors.password} isNew autoFocus />
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" busy={busy}>
          Save password
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** `isSet` is null until it is known. */
export function PasswordSettings({ isSet, onSet }: { isSet: boolean | null; onSet(): void }) {
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");
  const button = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  // The button is gone while the form is open, so focus returns to it when the form closes.
  useEffect(() => {
    if (!editing && wasEditing.current) button.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  return (
    <div className="grid gap-3">
      <h3 className="text-sm font-medium">Password</h3>
      <p className="text-sm text-ink-soft">
        {isSet ? "You can sign in with your password." : "Set a password to sign in without a passkey. Your passkeys keep working."}
      </p>
      {editing ? (
        <PasswordForm
          onSaved={() => {
            setEditing(false);
            setNote("Password saved. Your other devices were signed out.");
            onSet();
          }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <div>
          <Button
            ref={button}
            variant="quiet"
            disabled={isSet === null}
            onClick={() => {
              setNote("");
              setEditing(true);
            }}
          >
            {isSet ? "Change password" : "Set a password"}
          </Button>
        </div>
      )}
      <p role="status" className="text-sm text-ink-soft">
        {note}
      </p>
    </div>
  );
}
