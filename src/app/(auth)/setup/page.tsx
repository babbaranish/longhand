import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SetupForm } from "@/components/auth/SetupForm";
import { accountExists } from "@/server/auth";

export const metadata: Metadata = { title: "Set up" };

export default async function SetupPage() {
  if (await accountExists()) redirect("/sign-in");
  return <SetupForm />;
}
