import type { Metadata } from "next";
import { SettingsForm } from "@/components/settings/SettingsForm";
import { requireUserId } from "@/server/session";
import { getPreferences } from "@/server/services/preferences";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const userId = await requireUserId();
  const preferences = await getPreferences(userId);
  return <SettingsForm initial={preferences} />;
}
