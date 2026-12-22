import type { Node } from "@tiptap/pm/model";
import { type Range, splitSentences } from "@/lib/checks/text";

/** Document positions, so the sentence is read from the document each time and never from a copy. */
export interface Sentence {
  from: number;
  to: number;
}

/** Chrome stops speaking after about 15 seconds, so a longer sentence is cut at its commas. */
const LONGEST = 180;

/** A hard break counts as a character, so positions match the text one for one. */
const sentencesIn = (block: Node, at: number): Sentence[] => {
  const text = block.textBetween(0, block.content.size, undefined, "\uFFFC");
  return splitSentences(text)
    .flatMap((range) => cutAtCommas(text, range))
    .map(({ start, end }) => ({ from: at + 1 + start, to: at + 1 + end }));
};

function cutAtCommas(text: string, { start, end }: Range): Range[] {
  if (end - start <= LONGEST) return [{ start, end }];
  const parts: Range[] = [];
  let from = start;
  let cut = -1;
  for (const match of text.slice(start, end).matchAll(/[,;:]\s+/g)) {
    const next = start + match.index + match[0].length;
    if (next - from > LONGEST && cut > from) {
      parts.push({ start: from, end: cut });
      from = cut;
    }
    cut = next;
  }
  parts.push({ start: from, end });
  return parts;
}

function blocksBetween(doc: Node, from: number, to: number) {
  const blocks: { node: Node; at: number }[] = [];
  doc.nodesBetween(from, to, (node, at) => {
    if (node.isTextblock) blocks.push({ node, at });
    return !node.isTextblock;
  });
  return blocks;
}

/** The first sentence that ends after `pos`: the one the cursor is in, or the next one. */
export function sentenceAfter(doc: Node, pos: number): Sentence | null {
  for (const { node, at } of blocksBetween(doc, pos, doc.content.size)) {
    const sentence = sentencesIn(node, at).find((s) => s.to > pos);
    if (sentence) return sentence;
  }
  return null;
}

/** The last sentence that starts before `pos`. */
export function sentenceBefore(doc: Node, pos: number): Sentence | null {
  for (const { node, at } of blocksBetween(doc, 0, pos).reverse()) {
    const sentence = sentencesIn(node, at).filter((s) => s.from < pos).at(-1);
    if (sentence) return sentence;
  }
  return null;
}

/** What is spoken: a hard break becomes a space. Empty when the sentence has been deleted. */
export const speechText = (doc: Node, { from, to }: Sentence) => doc.textBetween(from, to, " ", " ").trim();
