import * as Y from "yjs";

/** The chapter's comments sit beside its text in the same shared document, so they are saved and synced with it. */
export const COMMENTS_FIELD = "comments";
export const MAX_COMMENT = 2_000;
export const MAX_QUOTE = 200;

export const COMMENT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export interface Comment {
  id: string;
  text: string;
  /** The words it was written about, for when they are no longer in the text. */
  quote: string;
  createdAt: string | null;
  resolvedAt: string | null;
}
export type Places = ReadonlyMap<string, { from: number; to: number }>;
export type ListedComment = Comment & { placed: boolean };

const date = (value: unknown) => (typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null);
export const cleanComment = (text: string) => text.replace(/\r\n?/g, "\n").trim().slice(0, MAX_COMMENT);

const mapOf = (doc: Y.Doc) => doc.getMap<unknown>(COMMENTS_FIELD);

/** Anything can be in a shared document, so whatever does not look like a comment is left out. */
export function readComments(doc: Y.Doc): Map<string, Comment> {
  const comments = new Map<string, Comment>();
  for (const [id, stored] of mapOf(doc).entries()) {
    const value: unknown = stored instanceof Y.Map ? stored.toJSON() : stored;
    if (!COMMENT_ID.test(id) || typeof value !== "object" || value === null) continue;
    const { text, quote, createdAt, resolvedAt } = value as Record<string, unknown>;
    if (typeof text !== "string" || !text.trim()) continue;
    comments.set(id, {
      id,
      text: text.slice(0, MAX_COMMENT),
      quote: typeof quote === "string" ? quote.slice(0, MAX_QUOTE) : "",
      createdAt: date(createdAt),
      resolvedAt: date(resolvedAt),
    });
  }
  return comments;
}

/** Each field is stored on its own, so an edit on one device and a resolve on another both last. */
export function putComment(doc: Y.Doc, { id, ...fields }: Comment, origin?: unknown): void {
  doc.transact(() => {
    const stored = new Y.Map<unknown>(Object.entries(fields).filter(([, value]) => value !== null));
    mapOf(doc).set(id, stored);
  }, origin);
}

export function updateComment(doc: Y.Doc, id: string, patch: { text?: string; resolvedAt?: string | null }): void {
  const stored = mapOf(doc).get(id);
  if (!(stored instanceof Y.Map)) return;
  const text = patch.text === undefined ? "" : cleanComment(patch.text);
  doc.transact(() => {
    if (text && text !== stored.get("text")) stored.set("text", text);
    if (patch.resolvedAt === null) stored.delete("resolvedAt");
    else if (patch.resolvedAt) stored.set("resolvedAt", patch.resolvedAt);
  });
}

export function removeComment(doc: Y.Doc, id: string, origin?: unknown): void {
  doc.transact(() => mapOf(doc).delete(id), origin);
}

/** Text order, then those whose text is gone, oldest first. */
export function arrange(comments: ReadonlyMap<string, Comment>, places: Places) {
  const listed = [...comments.values()]
    .sort((a, b) => {
      const [here, there] = [places.get(a.id), places.get(b.id)];
      if (here && there) return here.from - there.from || here.to - there.to;
      if (here || there) return here ? -1 : 1;
      return (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
    })
    .map((comment): ListedComment => ({ ...comment, placed: places.has(comment.id) }));
  return { open: listed.filter((one) => !one.resolvedAt), resolved: listed.filter((one) => one.resolvedAt) };
}
