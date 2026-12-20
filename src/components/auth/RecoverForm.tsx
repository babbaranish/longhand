"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button, Field, Input } from "@/components/ui";
import { signInWithRecoveryCode } from "@/lib/auth-client";

export function RecoverForm() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await signInWithRecoveryCode(code);
      router.replace("/settings#security");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-8 grid gap-5">
      <Field label="Recovery code" hint="16 letters and numbers. Dashes and capitals do not matter." error={error}>
        <Input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          required
          maxLength={40}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-5">
        <Button type="submit" busy={busy}>
          Sign in
        </Button>
        <Link href="/sign-in" className="inline-flex items-center text-sm text-ink-soft underline hover:text-ink max-md:min-h-11">
          Use a passkey instead
        </Link>
      </div>
    </form>
  );
}
