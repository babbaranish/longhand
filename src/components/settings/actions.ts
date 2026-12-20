import type { OnlyCopy } from "@/lib/manuscript/local";

/** Plain text of chapters that exist only in this browser. No formatting and no images. */
export function onlyCopiesText(chapters: OnlyCopy[]): string {
  return chapters.map((chapter) => chapter.text).join("\n\n* * *\n\n");
}

/** The message of an error, shown as it is. The fallback is for errors without one. */
export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function downloadText(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
