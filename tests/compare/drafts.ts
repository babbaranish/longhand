import { getSchema } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { type Comparison, compareDocs } from "@/lib/compare/diff";
import { manuscriptExtensions } from "@/lib/editor/extensions";

export const schema = getSchema(manuscriptExtensions());
export const p = (text: string) => schema.node("paragraph", null, text ? [schema.text(text)] : []);
export const draft = (...blocks: (string | Node)[]) =>
  schema.node("doc", null, blocks.map((block) => (typeof block === "string" ? p(block) : block)));

export function compare(left: Node, right: Node, late?: () => boolean): Comparison {
  const job = compareDocs(left, right, late);
  for (;;) {
    const step = job.next();
    if (step.done) return step.value;
  }
}

const PEOPLE = ["Ines", "Marta", "the keeper", "her brother", "the old captain", "a stranger", "Tomas", "the widow Aldana"];
const DID = ["walked down to", "looked back at", "said nothing about", "had never trusted", "waited beside", "dreamed of", "painted"];
const PLACES = ["the harbour", "the long wall", "a window full of rain", "the last house", "the lamp", "the cold kitchen", "an empty ferry"];
const WHY = ["while the tide went out", "because the letter had not come", "and the gulls went quiet", "until the light failed", "as if nothing had happened"];

/** Prose of about this many words, the same every time for a seed, and different for another. */
export function prose(words: number, seed: number): string[] {
  let next = seed * 7919 + 1;
  const pick = (list: string[]) => list[(next = (next * 48_271) % 2_147_483_647) % list.length];
  const out: string[] = [];
  for (let count = 0; count < words; ) {
    const sentences = Array.from({ length: 1 + (next % 5) }, () => `${pick(PEOPLE)} ${pick(DID)} ${pick(PLACES)} ${pick(WHY)}.`);
    const text = sentences.join(" ");
    out.push(text);
    count += text.split(" ").length;
  }
  return out;
}
