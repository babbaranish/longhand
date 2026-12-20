"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Field, Input, useFieldErrors } from "@/components/ui";
import { CodeError, regenerateRecoveryCodes, setUp } from "@/lib/auth-client";
import { RecoveryCodes } from "./RecoveryCodes";
import { setupForm } from "./schemas";
import { setupCodeFrom } from "./setup-code";

export function SetupForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [created, setCreated] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { errors, valid, formProps, refuse } = useFieldErrors(setupForm, { name, code });

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      // The account can exist while its codes failed to load, so a retry must not create it again.
      if (!created) {
        await setUp(name, setupCodeFrom(code));
        setCreated(true);
      }
      setCodes(await regenerateRecoveryCodes());
    } catch (e) {
      if (e instanceof CodeError) refuse("code", e.message);
      else setError((e as Error).message);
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
      {!created && (
        <p className="mt-3 text-ink-soft">
          Your passkey will only work at the address you are using now. If you also want to write on your phone, read
          “Use it on your phone” in docs/RUN-LOCALLY.md first.
        </p>
      )}
      <form {...formProps(() => void submit())} className="mt-8 grid gap-5">
        {!created && (
          <>
            <Field label="Your name" required error={errors.name} valid={valid.name}>
              <Input name="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" />
            </Field>
            <Field
              label="Setup code"
              required
              error={errors.code}
              hint="A long code made when Longhand was installed. The file docs/RUN-LOCALLY.md in the Longhand folder shows how to find it. Paste only the part after SETUP_CODE=."
            >
              <Input
                name="code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                maxLength={220}
                autoComplete="off"
                spellCheck={false}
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
