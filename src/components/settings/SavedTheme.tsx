"use client";
import { useEffect } from "react";
import { api } from "@/lib/api";
import type { Theme } from "@/lib/types";

/** In a browser without the theme cookie: shows the saved theme, and saves it again to get the cookie. */
export function SavedTheme({ theme }: { theme: Theme }) {
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    // Only the first paint of the next visit depends on it.
    api("/api/preferences", { method: "PATCH", body: { theme } }).catch(() => {});
  }, [theme]);
  return null;
}
