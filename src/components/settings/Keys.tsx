"use client";
import { useSyncExternalStore } from "react";
import { display } from "@/lib/editor/shortcuts";

const never = () => () => {};

/** A shortcut in the browser's own symbols. The server cannot know them, so the first drawing matches the server's. */
export function Keys({ keys }: { keys: string }) {
  return useSyncExternalStore(never, () => display(keys), () => display(keys, false));
}
