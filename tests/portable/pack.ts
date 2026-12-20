import { createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getSchema } from "@tiptap/core";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import { unzipSync, zipSync } from "fflate";
import * as Y from "yjs";
import { type Comment, putComment } from "@/lib/comments/comments";
import { manuscriptExtensions } from "@/lib/editor/extensions";
import { YJS_FIELD } from "@/lib/types";

type Files = Record<string, unknown>;

const now = "2026-12-20T10:00:00.000Z";
const times = { createdAt: now, updatedAt: now };
const bytesOf = (value: unknown) => (value instanceof Uint8Array ? value : Buffer.from(JSON.stringify(value)));

/** A .longhand file with a manifest that fits its entries, so that a test can damage one thing at a time. */
export function pack(files: Files, manifest: Record<string, unknown> = {}): Uint8Array {
  const entries = Object.fromEntries(
    Object.entries(files).map(([name, value]) => {
      const bytes = bytesOf(value);
      return [name, { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }];
    }),
  );
  const top = { format: "longhand", version: 1, exportedAt: now, entries, ...manifest };
  const all = { ...files, "manifest.json": top };
  return zipSync(Object.fromEntries(Object.entries(all).map(([name, value]) => [name, new Uint8Array(bytesOf(value))])));
}

export const unpack = (zip: Uint8Array): Record<string, Uint8Array> => {
  const files = unzipSync(zip);
  delete files["manifest.json"];
  return files;
};

export const json = (bytes: Uint8Array) => JSON.parse(Buffer.from(bytes).toString());

export async function save(folder: string, zip: Uint8Array): Promise<string> {
  const path = join(folder, `${randomUUID()}.longhand`);
  await writeFile(path, zip);
  return path;
}

export const paragraph = (text: string, marks?: unknown[]) => ({
  type: "paragraph",
  content: [{ type: "text", text, ...(marks && { marks }) }],
});
/** For more blocks than a call can take as arguments. */
export const longDoc = (length: number, block: (index: number) => unknown) => ({ type: "doc", content: Array.from({ length }, (_, i) => block(i)) });
export const docOf = (...content: unknown[]) => ({ type: "doc", content });

export const nodeOf = (fields: Record<string, unknown> = {}) => ({
  ...times, id: randomUUID(), parentId: null, section: "body", kind: "chapter", title: "One", description: "", notes: "",
  status: null, position: 0, deletedAt: null, ...fields,
});
export const draftOf = (nodeId: string, fields: Record<string, unknown> = {}) => ({
  ...times, nodeId, name: "First draft", isPrimary: true, deletedAt: null, content: docOf(paragraph("Some words")), comments: [],
  versions: [], ...fields,
});

/** The smallest good book: one chapter with one draft. */
export function smallBook() {
  const id = randomUUID();
  const node = nodeOf();
  const book = {
    project: {
      ...times, id, sourceId: null, title: "Small", subtitle: "", description: "", synopsis: "", type: "novel", genre: "",
      status: "idea", cloth: "bottle", targetWords: null, coverAssetId: null, frontMatter: {}, lastOpenedAt: null,
      archivedAt: null, deletedAt: null,
    },
    nodes: [node] as ReturnType<typeof nodeOf>[],
    entries: [] as unknown[],
    goals: [] as unknown[],
    writingDays: [] as unknown[],
  };
  const bookFile = `books/${id}/book.json`;
  const draftFile = `books/${id}/drafts/${node.id}.json`;
  return { id, node, book, bookFile, draftFile, files: { [bookFile]: book, [draftFile]: draftOf(node.id) } as Files };
}

const schema = getSchema(manuscriptExtensions());
/** A text as the editor would have stored it, without any of the checks that a file gets. */
export function storedState(content: unknown, comments: Comment[] = []): Uint8Array {
  const doc = new Y.Doc();
  prosemirrorJSONToYXmlFragment(schema, content as object, doc.getXmlFragment(YJS_FIELD));
  for (const comment of comments) putComment(doc, comment);
  return Y.encodeStateAsUpdate(doc);
}

export const commentOf = (id: string = randomUUID()): Comment => ({ id, text: "A note", quote: "", createdAt: now, resolvedAt: null });
export const commentMark = (id: string) => ({ type: "comment", attrs: { id } });

const repeat = (times: number, inner: unknown, wrap: (inner: unknown) => unknown) => {
  for (let i = 0; i < times; i++) inner = wrap(inner);
  return inner;
};
export const quotes = (levels: number, inner: unknown) => repeat(levels, inner, (one) => ({ type: "blockquote", content: [one] }));
/** As the editor nests them: every item starts with its own paragraph. */
export const lists = (levels: number, inner: unknown) =>
  repeat(levels, inner, (one) => ({ type: "bulletList", content: [{ type: "listItem", content: [paragraph("x"), one] }] }));
