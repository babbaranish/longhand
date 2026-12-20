"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";
import { signIn } from "@/lib/auth-client";

export function SignInForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await signIn();
      router.replace("/");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="mt-8 grid justify-items-start gap-5">
      <Button busy={busy} onClick={submit}>
        Sign in with a passkey
      </Button>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <Link href="/recover" className="inline-flex items-center text-sm text-ink-soft underline hover:text-ink max-md:min-h-11">
        Use a recovery code instead
      </Link>
    </div>
  );
}
