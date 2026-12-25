import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { RecoverForm } from "@/components/auth/RecoverForm";
import { accountExists } from "@/server/auth";

export const metadata: Metadata = { title: "Use a recovery code" };

export default async function RecoverPage() {
  if (!(await accountExists())) redirect("/setup");
  return (
    <>
      <h1 className="font-serif text-3xl">Use a recovery code</h1>
      <p className="mt-3 text-ink-soft">
        Enter one of your saved recovery codes. Each code works once. Next, you will go to settings. Set a new
        password or add a passkey there within ten minutes, or you will need another code.
      </p>
      <RecoverForm />
    </>
  );
}
