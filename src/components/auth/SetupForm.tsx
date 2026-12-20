"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button, Field, Input } from "@/components/ui";
import { regenerateRecoveryCodes, setUp } from "@/lib/auth-client";
import { RecoveryCodes } from "./RecoveryCodes";

export function SetupForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [created, setCreated] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // The account can exist while its codes failed to load, so a retry must not create it again.
      if (!created) {
        await setUp(name, code);
        setCreated(true);
      }
      setCodes(await regenerateRecoveryCodes());
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  if (codes) {
    return (
      <div data-print className="text-ink print:scheme-light">
        <h1 className="mb-3 font-serif text-3xl">Save your recovery codes</h1>
        <RecoveryCodes codes={codes} onDone={() => router.replace("/")} />
      </div>
    );
  }

  return (
    <>
      <h1 className="font-serif text-3xl">Set up Longhand</h1>
      <p className="mt-3 text-ink-soft">
        {created
          ? "Your passkey is ready. The last step is to save your recovery codes."
          : "This makes the one account that can open your books. You will sign in with a passkey, using your fingerprint, face or device password."}
      </p>
      <form onSubmit={submit} className="mt-8 grid gap-5">
        {!created && (
          <>
            <Field label="Your name">
              <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoComplete="name" />
            </Field>
            <Field label="Setup code" hint="The SETUP_CODE that was made when you set up Longhand. The run guide shows how to find it.">
              <Input
                type="password"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
                maxLength={200}
                autoComplete="off"
              />
            </Field>
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" busy={busy} className="justify-self-start">
          {created ? "Show my recovery codes" : "Create my passkey"}
        </Button>
      </form>
    </>
  );
}
