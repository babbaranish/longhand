/** The one definition of a word, shared by the editor, the server and the statistics. */
// A mark (\p{M}) only attaches to the letter before it, so a stray mark is not a word.
const WORD = /(?:[\p{L}\p{N}]\p{M}*)+(?:['’\-‑.](?:[\p{L}\p{N}]\p{M}*)+)*/gu;

export function countWords(text: string): number {
  return text.match(WORD)?.length ?? 0;
}

export function localDay(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
