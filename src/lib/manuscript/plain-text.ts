import * as Y from "yjs";
import { arrange, readComments } from "@/lib/comments/comments";
import { YJS_FIELD } from "@/lib/types";

export type TextParent = Y.XmlFragment | Y.XmlElement;

/** Stands in for an inline image or anything else that is not text, so that words on its two sides stay apart. */
export const OBJECT = "\uFFFC";

/** The text as the server stores and counts it. The numbers shown while typing come from the same two functions. */
export function plainText(doc: Y.Doc): string {
  return leafBlocks(doc.getXmlFragment(YJS_FIELD))
    .map(leafText)
    .filter((text) => text !== "")
    .join("\n\n");
}

/** The chapter's comments as a section to put after its text, or nothing. */
export function commentsText(doc: Y.Doc): string {
  const { open, resolved } = arrange(readComments(doc), new Map());
  const comments = [...open, ...resolved].map(({ quote, text, resolvedAt }) => {
    const about = (quote ? `On "${quote}"` : "Comment") + (resolvedAt ? " (resolved)" : "");
    return `\n\n${about}:\n${text}`;
  });
  return comments.length > 0 ? `\n\nComments${comments.join("")}` : "";
}

/** The innermost elements in reading order: those holding text, and childless ones such as a scene break. */
export function leafBlocks(parent: TextParent): TextParent[] {
  const children = parent.toArray();
  if (children.length === 0 || children.some((child) => child instanceof Y.XmlText)) return [parent];
  return children.flatMap((child) => (child instanceof Y.XmlElement ? leafBlocks(child) : []));
}

export const isSceneBreak = (block: TextParent) => block instanceof Y.XmlElement && block.nodeName === "sceneBreak";

export function leafText(block: TextParent): string {
  if (isSceneBreak(block)) return "* * *";
  // Postgres text cannot hold a null character: one pasted in would stop the chapter from ever saving again.
  return block.toArray().map(inline).join("").replaceAll("\0", "");
}

function inline(child: unknown): string {
  if (child instanceof Y.XmlText) {
    return child
      .toDelta()
      .map((part: { insert: unknown }) => (typeof part.insert === "string" ? part.insert : OBJECT))
      .join("");
  }
  return child instanceof Y.XmlElement && child.nodeName === "hardBreak" ? "\n" : "";
}
