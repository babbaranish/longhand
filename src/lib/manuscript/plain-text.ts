import * as Y from "yjs";
import { arrange, readComments } from "@/lib/comments/comments";
import { YJS_FIELD } from "@/lib/types";

/** The chapter as text, in the form toPlainText gives it on the server, which the browser can't import. */
export function plainText(doc: Y.Doc): string {
  return blocks(doc.getXmlFragment(YJS_FIELD))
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

function blocks(parent: Y.XmlFragment | Y.XmlElement): string[] {
  const children = parent.toArray();
  if (parent instanceof Y.XmlElement && parent.nodeName === "sceneBreak") return ["* * *"];
  if (!children.some((child) => child instanceof Y.XmlText)) {
    return children.flatMap((child) => (child instanceof Y.XmlElement ? blocks(child) : []));
  }
  return [children.map(inline).join("")];
}

function inline(child: unknown): string {
  if (child instanceof Y.XmlText) {
    return child
      .toDelta()
      .map((part: { insert: unknown }) => (typeof part.insert === "string" ? part.insert : "\uFFFC"))
      .join("");
  }
  return child instanceof Y.XmlElement && child.nodeName === "hardBreak" ? "\n" : "";
}
