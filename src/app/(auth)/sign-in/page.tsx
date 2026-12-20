import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignInForm } from "@/components/auth/SignInForm";
import { accountExists } from "@/server/auth";
import { getUserId } from "@/server/session";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage() {
  if (!(await accountExists())) redirect("/setup");
  if (await getUserId()) redirect("/");
  return (
    <>
      <h1 className="font-serif text-3xl">Welcome back</h1>
      <p className="mt-3 text-ink-soft">Sign in with the passkey saved on this device or your phone.</p>
      <SignInForm />
    </>
  );
}
