import * as Y from "yjs";
import { YJS_FIELD } from "@/lib/types";

/** A browser window: its own Yjs document, like the one the editor binds to. */
export function client(state?: Uint8Array): Y.Doc {
  const doc = new Y.Doc();
  if (state) Y.applyUpdate(doc, state);
  return doc;
}

export const body = (doc: Y.Doc) => doc.getXmlFragment(YJS_FIELD);
export const stateOf = (doc: Y.Doc) => Y.encodeStateAsUpdate(doc);

type Marks = Record<string, object>;
type Inline = string | [string, Marks] | Y.XmlElement;

export function el(name: string, children: (Y.XmlElement | Y.XmlText)[] = [], attrs: Record<string, string> = {}) {
  const node = new Y.XmlElement(name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.insert(0, children);
  return node;
}

/** A paragraph. Neighbouring strings share one XmlText, as the editor writes them. */
export function p(...inline: Inline[]) {
  const children: (Y.XmlElement | Y.XmlText)[] = [];
  let run: { insert: string; attributes: Marks }[] = [];
  const flush = () => {
    if (run.length === 0) return;
    const text = new Y.XmlText();
    text.applyDelta(run);
    children.push(text);
    run = [];
  };
  for (const part of inline) {
    if (part instanceof Y.XmlElement) {
      flush();
      children.push(part);
    } else if (typeof part === "string") run.push({ insert: part, attributes: {} });
    else run.push({ insert: part[0], attributes: part[1] });
  }
  flush();
  return el("paragraph", children);
}

export function write(doc: Y.Doc, ...blocks: Y.XmlElement[]) {
  const fragment = body(doc);
  fragment.insert(fragment.length, blocks);
  return doc;
}

/** The text run inside the nth top-level block. */
export function textIn(doc: Y.Doc, index: number) {
  return (body(doc).get(index) as Y.XmlElement).get(0) as Y.XmlText;
}
