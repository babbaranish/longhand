import * as Y from "yjs";
import { fromBase64, toBase64 } from "@/lib/base64";
import { YJS_FIELD, type SyncRequest, type SyncResponse } from "@/lib/types";

/** What the real server does with a sync, in plain Yjs and in memory. */
export class FakeServer {
  doc = new Y.Doc();
  revision = 0;
  requests: SyncRequest[] = [];
  savedAt = new Date(0).toISOString();
  today = { project: 0, all: 0 };
  count = (doc: Y.Doc) => textOf(doc).split(/\s+/).filter(Boolean).length;
  /** Runs instead of, before or after the merge. Calls `merge` to let the update through. */
  intercept: ((merge: () => SyncResponse) => SyncResponse | Promise<SyncResponse>) | null = null;

  transport = async (request: SyncRequest): Promise<SyncResponse> => {
    this.requests.push(request);
    const merge = () => this.merge(request);
    return this.intercept ? this.intercept(merge) : merge();
  };

  get text() {
    return textOf(this.doc);
  }

  /** Whether any request carried these words, whatever became of them afterwards. */
  received(words: string) {
    return this.requests.some(({ update }) => Buffer.from(fromBase64(update)).includes(words));
  }

  private merge(request: SyncRequest): SyncResponse {
    const before = Y.encodeStateAsUpdate(this.doc);
    if (request.update) Y.applyUpdate(this.doc, fromBase64(request.update));
    if (Buffer.compare(before, Y.encodeStateAsUpdate(this.doc)) !== 0) {
      this.revision++;
      this.savedAt = new Date().toISOString();
    }
    return {
      update: toBase64(Y.encodeStateAsUpdate(this.doc, fromBase64(request.stateVector))),
      revision: this.revision,
      wordCount: this.count(this.doc),
      projectWordCount: 100,
      savedAt: this.savedAt,
      today: this.today,
      // Yjs holds back edits whose predecessors are missing.
      ...(this.doc.store.pendingStructs ? { resend: true as const } : {}),
    };
  }
}

export const textOf = (doc: Y.Doc) => doc.getText("t").toString();
export const type = (doc: Y.Doc, text: string) => doc.getText("t").insert(doc.getText("t").length, text);

/** A request held open until the test settles it. */
export function gate() {
  let open!: () => void;
  let fail!: (error: unknown) => void;
  const passed = new Promise<void>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { passed, open, fail };
}

/** Paragraphs, for what happens to words when the paragraph around them goes. */
export const addParagraph = (doc: Y.Doc, text: string) => {
  const paragraph = new Y.XmlElement("paragraph");
  paragraph.insert(0, [new Y.XmlText(text)]);
  doc.getXmlFragment(YJS_FIELD).push([paragraph]);
};
export const typeIn = (doc: Y.Doc, paragraph: number, words: string) => {
  const text = (doc.getXmlFragment(YJS_FIELD).get(paragraph) as Y.XmlElement).get(0) as Y.XmlText;
  text.insert(text.length, words);
};
export const removeParagraph = (doc: Y.Doc, paragraph: number) => doc.getXmlFragment(YJS_FIELD).delete(paragraph, 1);
export const paragraphs = (doc: Y.Doc) => doc.getXmlFragment(YJS_FIELD).toArray().map((block) => block.toString());
