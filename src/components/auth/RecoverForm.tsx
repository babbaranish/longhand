"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Field, Input, useFieldErrors } from "@/components/ui";
import { CodeError, signInWithRecoveryCode } from "@/lib/auth-client";
import { recoverForm } from "./schemas";

export function RecoverForm() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const { errors, formProps, refuse } = useFieldErrors(recoverForm, { code });

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await signInWithRecoveryCode(code);
      router.replace("/settings#security");
    } catch (e) {
      if (e instanceof CodeError) refuse("code", e.message);
      else setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <form {...formProps(() => void submit())} className="mt-8 grid gap-5">
      <Field
        label="Recovery code"
        required
        hint="16 letters and numbers. Dashes and capitals do not matter."
        error={errors.code}
      >
        <Input
          name="code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          maxLength={40}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
      </Field>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap items-center gap-5">
        <Button type="submit" busy={busy}>
          Sign in
        </Button>
        <Link href="/sign-in" className="inline-flex items-center text-sm text-ink-soft underline hover:text-ink touch:min-h-11">
          Use a passkey instead
        </Link>
      </div>
    </form>
  );
}
