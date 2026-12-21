import * as Y from "yjs";
import { YJS_FIELD } from "@/lib/types";

/**
 * Who the first blank paragraph is from. Yjs gives every window a random number, so this one stands for nobody. It is the
 * highest there is, which puts the paragraph after text from a window that did not know of it, never in front.
 */
export const NOBODY = 0xffffffff;

/**
 * Gives a text without any block one blank paragraph. Every window, and the server, adds the very same one, so however
 * many do it at once, it is there once. It holds an empty text, so that words typed in two windows go into one text.
 *
 * shortcut: a heading, list or quote made of this shared first line on one device replaces it, which hides what a second
 * device typed in it before it synced. Those words are kept in the version "Late changes from another device". Bring them
 * back into the text if writers run into this.
 */
export function fillBlank(doc: Y.Doc): void {
  if (doc.getXmlFragment(YJS_FIELD).length > 0) return;
  // One that was removed can't come back, so the next one is from the next number.
  let from = NOBODY;
  while (Y.getState(doc.store, from) > 0) from--;
  const blank = new Y.Doc();
  blank.clientID = from;
  const paragraph = new Y.XmlElement("paragraph");
  paragraph.insert(0, [new Y.XmlText()]);
  blank.getXmlFragment(YJS_FIELD).insert(0, [paragraph]);
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(blank));
  blank.destroy();
}
