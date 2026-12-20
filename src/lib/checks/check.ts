import { remember } from "./cache";
import { harperCheck } from "./client";
import { ownFindings } from "./own";
import { plain } from "./text";
import type { Finding, ParagraphFinding } from "./types";

export interface CheckOptions {
  dictionary: string[];
  ignoredRules: string[];
}

const harperResults = new Map<string, ParagraphFinding[]>();
const harperPending = new Map<string, Promise<void>>();

export const isHarperLoaded = () => harperResults.size > 0;

/** Asks the grammar engine about every paragraph it has not seen. Rejects when the engine cannot be loaded. */
export async function loadHarper(paragraphs: string[]): Promise<void> {
  const unseen = paragraphs.filter((text) => /\p{L}/u.test(text) && !harperResults.has(text));
  await Promise.all(
    unseen.map((text) => {
      const pending =
        harperPending.get(text) ??
        harperCheck(text)
          .then((findings) => void remember(harperResults, text, () => findings))
          .finally(() => harperPending.delete(text));
      harperPending.set(text, pending);
      return pending;
    }),
  );
}

/** What is known now, one list per paragraph, with positions counted from the start of the paragraph. */
export function findingsFor(paragraphs: string[], { dictionary, ignoredRules }: CheckOptions): Finding[][] {
  const known = new Set(dictionary.map(plain));
  const off = new Set(ignoredRules);
  const counts = new Map<string, number>();
  const own = ownFindings(paragraphs);
  return paragraphs.map((text, index) =>
    [...own[index], ...(harperResults.get(text) ?? [])]
      .filter(({ rule, kind, excerpt }) => !off.has(rule) && !(kind === "spelling" && known.has(plain(excerpt))))
      .sort((a, b) => a.start - b.start || b.end - a.end)
      .map((finding) => {
        // Named by the words on either side, so it stays the same finding when the text around it moves.
        const { rule, start, end, excerpt } = finding;
        const before = /[\p{L}\p{M}\p{N}]*[^\p{L}\p{M}\p{N}]*$/u.exec(text.slice(Math.max(0, start - 20), start))![0];
        const after = /^[^\p{L}\p{M}\p{N}]*[\p{L}\p{M}\p{N}]*/u.exec(text.slice(end, end + 20))![0];
        const place = [rule, before, excerpt, after].join("|");
        const count = counts.get(place) ?? 0;
        counts.set(place, count + 1);
        return { ...finding, id: `${place}|${count}` };
      }),
  );
}

export async function checkText(text: string, options: CheckOptions): Promise<Finding[]> {
  const starts: number[] = [];
  const paragraphs: string[] = [];
  let position = 0;
  for (const part of text.split(/(\n{2,})/)) {
    if (!part.startsWith("\n\n")) {
      starts.push(position);
      paragraphs.push(part);
    }
    position += part.length;
  }
  await loadHarper(paragraphs);
  return findingsFor(paragraphs, options).flatMap((findings, index) =>
    findings.map((f) => ({ ...f, start: f.start + starts[index], end: f.end + starts[index] })),
  );
}
