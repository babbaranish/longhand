/** Content-Disposition for a download named after the book. The title is untrusted: it must not break the header. */
export function attachment(title: string, extension: string): string {
  const ascii = title
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9 _-]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .trim();
  // Control characters, half emoji, text direction marks, and characters file systems refuse.
  const full = [...title.replace(/[\p{Cc}\p{Cs}\u200e\u200f\u202a-\u202e\u2066-\u2069\\/:*?"<>|]/gu, " ").replace(/\s+/g, " ")]
    .slice(0, 120)
    .join("")
    .replace(/^[. ]+|[. ]+$/g, "");
  const encoded = encodeURIComponent(full || "Untitled").replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
  return `attachment; filename="${ascii || "Untitled"}.${extension}"; filename*=UTF-8''${encoded}.${extension}`;
}
