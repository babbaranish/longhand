import { SignOutListener } from "@/components/settings/SignOutListener";
import { ToastProvider } from "@/components/ui";
import { requireUserId } from "@/server/session";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  await requireUserId();
  return (
    <ToastProvider>
      <SignOutListener />
      {children}
    </ToastProvider>
  );
}
