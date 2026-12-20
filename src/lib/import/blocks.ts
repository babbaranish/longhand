import type { JSONContent } from "@tiptap/core";
import { isSafeLink } from "@/lib/editor/paste";

export { isSafeLink };

/** Something about the chosen file the writer can act on. The message is shown as it is. */
export class UnreadableFile extends Error {}

export interface Block {
  node: JSONContent;
  /** How high a heading stands: 0 for Word's Title style, then 1 to 9. */
  rank?: number;
  pageBreak?: boolean;
}

/** What a parser finds in a file. Notes are full sentences about what was left out or changed. */
export interface Reading {
  blocks: Block[];
  notes: string[];
}

export interface Style {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  href?: string;
}
export type Inline = { text: string; style: Style } | "break";

export interface Item {
  level: number;
  ordered: boolean;
  start: number;
  /** Items next to each other with another key belong to another list. */
  key: string;
  content: JSONContent[];
}

/** Hands the page back to the browser when this task has run long, and stops when the writer cancelled. */
export type Turn = () => Promise<void>;

export function turns(signal?: AbortSignal): Turn {
  let last = performance.now();
  return async () => {
    if (performance.now() - last > 24) {
      // Not a timer: browsers slow those down to one a second in a tab that is out of sight.
      await new Promise<void>((resolve) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
          port1.close();
          resolve();
        };
        port2.postMessage(null);
      });
      last = performance.now();
    }
    signal?.throwIfAborted();
  };
}

const marksOf = ({ href, ...style }: Style): NonNullable<JSONContent["marks"]> => [
  ...(isSafeLink(href) ? [{ type: "link", attrs: { href } }] : []),
  ...(["bold", "italic", "underline", "strike"] as const)
    // A link is already underlined.
    .filter((name) => style[name] && !(name === "underline" && isSafeLink(href)))
    .map((name) => ({ type: name })),
];

/** Editor text from pieces: neighbours that look the same are joined, and blank ends are dropped. */
export function inlineContent(pieces: Inline[]): JSONContent[] {
  const nodes: JSONContent[] = [];
  let lastMarks = "";
  for (const piece of pieces) {
    if (piece === "break") {
      nodes.push({ type: "hardBreak" });
      lastMarks = "";
    } else if (piece.text) {
      const marks = marksOf(piece.style);
      const key = JSON.stringify(marks);
      const last = nodes.at(-1);
      if (last?.type === "text" && key === lastMarks) last.text += piece.text;
      else nodes.push({ type: "text", text: piece.text, ...(marks.length > 0 && { marks }) });
      lastMarks = key;
    }
  }
  const trim = (at: 0 | -1) => {
    for (let node = nodes.at(at); node; node = nodes.at(at)) {
      const text = at === 0 ? node.text?.trimStart() : node.text?.trimEnd();
      if (text) {
        node.text = text;
        return;
      }
      if (at === 0) nodes.shift();
      else nodes.pop();
    }
  };
  trim(0);
  trim(-1);
  return nodes;
}

export function plainText(node: JSONContent): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  const between = node.type === "paragraph" || node.type === "heading" ? "" : "\n";
  return (node.content ?? []).map(plainText).join(between);
}

export const paragraph = (content: JSONContent[], textAlign?: string): JSONContent => ({
  type: "paragraph",
  ...(textAlign && { attrs: { textAlign } }),
  ...(content.length > 0 && { content }),
});

export const SCENE_BREAK: JSONContent = { type: "sceneBreak" };
const MARKS = /^(?:\*[\s*]*|#[\s#]*|~[\s~]*|(?:[-\u2013\u2014_]\s*){3,}|[•·⁂❦❧§]\s*(?:[•·⁂❦❧§]\s*)*)$/;

/** A line that only divides scenes. Centred, any line of mere ornaments does. */
export const isSceneBreak = (text: string, centred = false): boolean => {
  const line = text.trim();
  return line.length > 0 && line.length < 60 && (MARKS.test(line) || (centred && !/[\p{L}\p{N}?!\u2026]/u.test(line)));
};

/** Turns a flat run of items with levels, which is how Word writes lists, into nested lists. */
export function nestItems(items: Item[]): JSONContent[] {
  const lists: JSONContent[] = [];
  const open: { level: number; key: string; items: JSONContent[] }[] = [];
  for (const { level, ordered, start, key, content } of items) {
    while (open.length > 0 && (open[open.length - 1].level > level || (open[open.length - 1].level === level && open[open.length - 1].key !== key))) {
      open.pop();
    }
    let top = open.at(-1);
    if (!top || top.level < level) {
      const list: JSONContent = {
        type: ordered ? "orderedList" : "bulletList",
        ...(ordered && start !== 1 && { attrs: { start } }),
        content: [],
      };
      if (top) top.items[top.items.length - 1].content!.push(list);
      else lists.push(list);
      top = { level, key, items: list.content! };
      open.push(top);
    }
    top.items.push({ type: "listItem", content });
  }
  return lists;
}

export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

export const hoverTitles = (count: number) => count > 0 && `The hidden title of ${plural(count, "link")} was left out.`;

export const unsafeLinks = (count: number) =>
  count > 0 && `${plural(count, "link")} that did not lead to a web or email address ${count === 1 ? "was" : "were"} kept as plain words.`;
