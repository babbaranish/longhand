"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, useFieldErrors } from "@/components/ui";
import { CodeError, signIn, signInWithPassword } from "@/lib/auth-client";
import { PasswordField } from "./PasswordField";
import { passwordForm } from "./schemas";

/** Offers only the ways to sign in that have been set up. */
export function SignInForm({ methods }: { methods: { password: boolean; passkey: boolean } }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"password" | "passkey" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { errors, formProps, refuse } = useFieldErrors(passwordForm, { password });

  async function submit(method: "password" | "passkey") {
    if (busy) return;
    setBusy(method);
    setError(null);
    try {
      await (method === "password" ? signInWithPassword(password) : signIn());
      router.replace("/");
    } catch (e) {
      if (e instanceof CodeError && method === "password") refuse("password", e.message);
      else setError((e as Error).message);
      setBusy(null);
    }
  }

  return (
    <div className="mt-8 grid gap-5">
      {methods.password && (
        <form {...formProps(() => void submit("password"))} className="grid gap-5">
          <PasswordField value={password} onChange={setPassword} error={errors.password} />
          <Button type="submit" busy={busy === "password"} className="justify-self-start">
            Sign in
          </Button>
        </form>
      )}
      {methods.passkey && (
        <Button
          variant={methods.password ? "quiet" : undefined}
          busy={busy === "passkey"}
          onClick={() => void submit("passkey")}
          className="justify-self-start"
        >
          Sign in with a passkey
        </Button>
      )}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <Link href="/recover" className="inline-flex items-center justify-self-start text-sm text-ink-soft underline hover:text-ink touch:min-h-11">
        Use a recovery code instead
      </Link>
    </div>
  );
}
