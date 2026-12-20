import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { THEMES, type Theme } from "@/lib/types";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Longhand", template: "%s | Longhand" },
  description: "Your private writing desk.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#dce3e4" },
    { media: "(prefers-color-scheme: dark)", color: "#121922" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The theme comes from a cookie so the first paint is already right, without an inline script.
  const saved = (await cookies()).get("theme")?.value as Theme | undefined;
  const theme = saved && THEMES.includes(saved) ? saved : "system";
  return (
    <html lang="en" data-theme={theme}>
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
