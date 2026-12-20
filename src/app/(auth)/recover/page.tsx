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
        Enter one of the codes you saved when you set up Longhand. Each code works once. You will then go to settings,
        where you can add a new passkey.
      </p>
      <RecoverForm />
    </>
  );
}
