"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Field, Input, useFieldErrors } from "@/components/ui";
import { CodeError, regenerateRecoveryCodes, setUp, setUpWithPassword } from "@/lib/auth-client";
import { PasswordField } from "./PasswordField";
import { RecoveryCodes } from "./RecoveryCodes";
import { passkeySetupForm, setupForm } from "./schemas";
import { setupCodeFrom } from "./setup-code";

export function SetupForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [withPasskey, setWithPasskey] = useState(false);
  const [created, setCreated] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { errors, valid, formProps, refuse } = useFieldErrors(withPasskey ? passkeySetupForm : setupForm, {
    name,
    code,
    password,
  });

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      // The account can exist while its codes failed to load, so a retry must not create it again.
      if (!created) {
        if (withPasskey) await setUp(name, setupCodeFrom(code));
        else await setUpWithPassword(name, setupCodeFrom(code), password);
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
          ? "Your account is ready. The last step is to save your recovery codes."
          : "This makes the one account that can open your books. Choose a password or a passkey. You can add the other one later in Settings."}
      </p>
      {!created && withPasskey && (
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
            {!withPasskey && <PasswordField value={password} onChange={setPassword} error={errors.password} isNew />}
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-5">
          <Button type="submit" busy={busy}>
            {created ? "Show my recovery codes" : withPasskey ? "Create my passkey" : "Create my account"}
          </Button>
          {!created && (
            <Button variant="quiet" disabled={busy} onClick={() => setWithPasskey(!withPasskey)}>
              {withPasskey ? "Use a password instead" : "Use a passkey instead"}
            </Button>
          )}
        </div>
      </form>
    </>
  );
}
