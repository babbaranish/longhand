import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignInForm } from "@/components/auth/SignInForm";
import { signInMethods } from "@/server/auth";
import { getUserId } from "@/server/session";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage() {
  const methods = await signInMethods();
  if (!methods.password && !methods.passkey) redirect("/setup");
  if (await getUserId()) redirect("/");
  return (
    <>
      <h1 className="font-serif text-3xl">Welcome back</h1>
      <p className="mt-3 text-ink-soft">
        {!methods.password
          ? "Sign in with the passkey saved on this device or your phone."
          : methods.passkey
            ? "Sign in with your password or a passkey."
            : "Sign in with your password."}
      </p>
      <SignInForm methods={methods} />
    </>
  );
}
