"use client";

import { useState } from "react";
import { Field, Input } from "@/components/ui";
import { MAX_PASSWORD, MIN_PASSWORD } from "@/lib/password";

/** A password with a way to read it back, so it need not be typed twice. */
export function PasswordField({
  label = "Password",
  value,
  onChange,
  error,
  isNew = false,
  autoFocus,
}: {
  label?: string;
  value: string;
  onChange(value: string): void;
  error?: string;
  isNew?: boolean;
  autoFocus?: boolean;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div className="grid gap-2">
      {/* Password managers save a name with each password. Longhand has one account, so the name is always the same. */}
      <input type="text" name="username" autoComplete="username" value="Longhand" readOnly hidden />
      <Field
        label={label}
        required
        error={error}
        hint={isNew ? `At least ${MIN_PASSWORD} characters. A few unrelated words work well.` : undefined}
      >
        <Input
          name="password"
          type={shown ? "text" : "password"}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          maxLength={MAX_PASSWORD}
          autoComplete={isNew ? "new-password" : "current-password"}
          autoCapitalize="none"
          spellCheck={false}
          autoFocus={autoFocus}
        />
      </Field>
      <label className="flex items-center gap-2 justify-self-start text-sm text-ink-soft touch:min-h-11">
        <input type="checkbox" checked={shown} onChange={(event) => setShown(event.target.checked)} />
        Show password
      </label>
    </div>
  );
}
