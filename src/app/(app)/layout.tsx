import { cookies } from "next/headers";
import { SavedTheme } from "@/components/settings/SavedTheme";
import { SignOutListener } from "@/components/settings/SignOutListener";
import { ToastProvider } from "@/components/ui";
import { getPreferences } from "@/server/services/preferences";
import { requireUserId } from "@/server/session";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const userId = await requireUserId();
  const theme = (await cookies()).has("theme") ? null : (await getPreferences(userId)).theme;
  return (
    <ToastProvider>
      <SignOutListener />
      {theme && <SavedTheme theme={theme} />}
      {children}
    </ToastProvider>
  );
}
