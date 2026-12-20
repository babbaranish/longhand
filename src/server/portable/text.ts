import { getSchema, type JSONContent } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { prosemirrorToYXmlFragment } from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { type Comment, COMMENT_ID, putComment, readComments } from "@/lib/comments/comments";
import { manuscriptExtensions } from "@/lib/editor/extensions";
import { isSafeLink } from "@/lib/editor/paste";
import { YJS_FIELD } from "@/lib/types";
import { toJSON } from "@/server/manuscript/yjs";
import { BadFile, MAX_COMMENTS, MAX_TOTAL_PIECES } from "./format";

const schema = getSchema(manuscriptExtensions());
const MARK_ORDER = Object.keys(schema.marks);

/** The new id of an image, or undefined when it is not there. */
export type ImageOf = (imageId: string) => string | undefined;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** ProseMirror checks how nodes fit together but takes any value in an attribute, so those are checked here. */
const ATTRIBUTES: Record<string, (value: unknown) => boolean> = {
  textAlign: (value) => value === null || ["left", "center", "right", "justify"].includes(value as string),
  level: (value) => value === 1 || value === 2 || value === 3,
  start: (value) => Number.isSafeInteger(value),
  type: (value) => value === null || (typeof value === "string" && value.length <= 20),
  alt: (value) => typeof value === "string",
  href: isSafeLink,
  id: (value) => typeof value === "string" && COMMENT_ID.test(value),
};

/** How many lists and quotes can sit inside each other, counted in nodes: a list inside a list takes two. */
const MAX_NESTING = 90;
/** On one piece of text. ProseMirror compares every mark with every other. */
const MAX_MARKS = 100;
/** Blocks, pieces of text and marks in one text. A chapter of 200,000 words has far fewer. */
const MAX_PIECES = 250_000;
const NESTING = ["blockquote", "bulletList", "orderedList"];

interface Reading {
  imageOf: ImageOf;
  /** Called for anything wrong, which is then left out or made simpler. */
  problem: () => void;
  pieces: number;
}

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The paragraphs, headings and pictures inside lists and quotes, without those. */
const unnested = (value: unknown): unknown[] =>
  isRecord(value) && [...NESTING, "listItem"].includes(value.type as string) ? listOf(value.content).flatMap(unnested) : [value];

const isInline = (node: JSONContent) => node.type === "text" || node.type === "hardBreak";

/** Plain words, with a line for each block so that the words of two blocks never run together. */
function wordsIn(node: JSONContent): string {
  if (node.type === "hardBreak") return "\n";
  if (typeof node.text === "string") return node.text;
  const children = listOf(node.content) as JSONContent[];
  const words = children.map(wordsIn);
  return children.every(isInline) ? words.join("") : words.filter(Boolean).join("\n");
}

/** Only what the editor knows, with image ids swapped. More than one node only when nesting that is too deep is undone. */
function tidy(value: unknown, reading: Reading, depth = 0): JSONContent[] {
  const { imageOf, problem } = reading;
  if (!isRecord(value) || typeof value.type !== "string") throw new BadFile();
  if (depth > MAX_NESTING && NESTING.includes(value.type)) {
    problem();
    return unnested(value).flatMap((block) => tidy(block, reading, depth));
  }
  // An item, its paragraph and the text in that still fit. Nothing the editor makes goes deeper.
  if (depth > MAX_NESTING + 3) {
    problem();
    const text = wordsIn(value as JSONContent);
    return text ? [{ type: "text", text }] : [];
  }
  if (++reading.pieces > MAX_PIECES) problem();
  const attributes = (from: unknown) => {
    const out: Record<string, unknown> = {};
    if (from !== undefined && !isRecord(from)) problem();
    for (const [name, attribute] of Object.entries(isRecord(from) ? from : {})) {
      if (name === "assetId") {
        const image = typeof attribute === "string" ? imageOf(attribute) : undefined;
        // An image whose file is gone has no id. The picture's place in the text stays.
        if (image) out.assetId = image;
        else if (attribute !== null) problem();
      } else if (Object.hasOwn(ATTRIBUTES, name) && ATTRIBUTES[name](attribute)) out[name] = attribute;
      else problem();
    }
    return out;
  };
  for (const list of [value.marks, value.content]) if (list !== undefined && !Array.isArray(list)) problem();

  const node: JSONContent = { type: value.type };
  const attrs = attributes(value.attrs);
  if (Object.keys(attrs).length > 0) node.attrs = attrs;
  if (typeof value.text === "string") node.text = value.text;
  const stored = listOf(value.marks);
  if (stored.length > MAX_MARKS) problem();
  // Only comments can pile up. The looks of the words go first, so that they are never what is cut.
  const isComment = (mark: unknown) => isRecord(mark) && mark.type === "comment";
  const kept = [...stored.filter((mark) => !isComment(mark)), ...stored.filter(isComment)].slice(0, MAX_MARKS);
  reading.pieces += kept.length;
  const marks = kept.flatMap((mark) => {
    const known = isRecord(mark) && typeof mark.type === "string" && MARK_ORDER.includes(mark.type);
    const of = known ? { type: mark.type as string, attrs: attributes(mark.attrs) } : null;
    if (of && !(of.type === "link" && !of.attrs.href) && !(of.type === "comment" && !of.attrs.id)) return [of];
    problem();
    return [];
  });
  if (marks.length > 0) node.marks = marks.sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type));
  const content = listOf(value.content).flatMap((child) => tidy(child, reading, depth + 1));
  if (content.length > 0) node.content = content;
  return [node];
}

const piecesIn = (node: JSONContent): number =>
  (node.content ?? []).reduce((sum, child) => sum + piecesIn(child), 1 + (node.marks?.length ?? 0));

/** The blocks that fit, then the words of all others as one plain paragraph with a line for each. */
function shorten(blocks: JSONContent[]): JSONContent[] {
  let pieces = 3;
  const end = blocks.findIndex((block) => (pieces += piecesIn(block)) > MAX_PIECES);
  if (end < 0) return blocks;
  const text = blocks.slice(end).map(wordsIn).filter(Boolean).join("\n");
  return [...blocks.slice(0, end), ...(text ? [{ type: "paragraph", content: [{ type: "text", text }] }] : [])];
}

function toNode(json: JSONContent): Node {
  const node = schema.nodeFromJSON(json);
  node.check();
  return node;
}

const isEmpty = (json: JSONContent) => json.type === "doc" && !json.content;

/**
 * The text as the editor's own document, or null for a chapter nobody has written in. Anything wrong refuses the file.
 * `total` counts the pieces of all texts in a file.
 */
export function checkText(content: unknown, imageOf: ImageOf, total = { pieces: 0 }): Node | null {
  const problem = () => {
    throw new BadFile();
  };
  const reading = { imageOf, problem, pieces: 0 };
  const [json] = tidy(content, reading);
  if ((total.pieces += reading.pieces) > MAX_TOTAL_PIECES) problem();
  if (isEmpty(json)) return null;
  if (json.type !== "doc") throw new BadFile();
  try {
    return toNode(json);
  } catch {
    throw new BadFile();
  }
}

export function toState(node: Node | null, comments: Comment[]): Uint8Array {
  const doc = new Y.Doc();
  try {
    if (node) prosemirrorToYXmlFragment(node, doc.getXmlFragment(YJS_FIELD));
    for (const comment of comments) putComment(doc, comment);
    return Y.encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}

/** The blocks in a node without the node itself. Loose words become a paragraph. */
function lift(node: JSONContent): JSONContent[] {
  const blocks: JSONContent[] = [];
  let loose: JSONContent[] | null = null;
  for (const child of node.content ?? []) {
    if (isInline(child)) {
      if (!loose) blocks.push({ type: "paragraph", content: (loose = []) });
      loose.push(child);
    } else {
      loose = null;
      blocks.push(...(child.type === "listItem" ? lift(child) : [child]));
    }
  }
  return blocks;
}

/** An item needs a paragraph before anything else in it. */
function itemOf(node: JSONContent): JSONContent {
  const blocks = lift(node);
  return { type: "listItem", content: blocks[0]?.type === "paragraph" ? blocks : [{ type: "paragraph" }, ...blocks] };
}

function mend(node: JSONContent): JSONContent {
  if (node.type === "listItem") return itemOf(node);
  if (node.type === "blockquote") return { ...node, content: lift(node) };
  if (!NESTING.includes(node.type ?? "") || node.content?.some(isInline)) return node;
  return { ...node, content: node.content?.map((child) => (child.type === "listItem" ? child : itemOf({ content: [child] }))) };
}

/** Keeps every piece that fits the schema and mends what does not. What cannot be mended leaves its blocks in its place. */
function heal(node: JSONContent): JSONContent[] {
  const healed = node.content ? { ...node, content: node.content.flatMap(heal) } : node;
  for (const attempt of [healed, mend(healed)]) {
    try {
      toNode(attempt);
      return [attempt];
    } catch {
      // The next attempt, or its blocks below.
    }
  }
  if (node.type === "text") return node.text ? [{ type: "text", text: node.text }] : [];
  return lift(healed);
}

/**
 * A stored text for the file. Two windows editing at once can leave a piece the schema does not allow, such as a list
 * without items. The editor drops those when it opens the text; here they must not make the whole file unreadable.
 */
export function readText(
  state: Uint8Array,
  hasImage: (id: string) => boolean,
  total = { pieces: 0 },
): { content: JSONContent; comments: Comment[] } {
  const doc = new Y.Doc();
  let comments: Comment[];
  try {
    Y.applyUpdate(doc, state);
    comments = [...readComments(doc).values()].slice(0, MAX_COMMENTS);
  } finally {
    doc.destroy();
  }
  const reading = { imageOf: (id: string) => (hasImage(id) ? id : undefined), problem: () => {}, pieces: 0 };
  const [json] = tidy(toJSON(state), reading);
  if (reading.pieces > MAX_PIECES) json.content = shorten(json.content ?? []);
  total.pieces += Math.min(reading.pieces, MAX_PIECES);
  if (!isEmpty(json)) {
    try {
      toNode(json);
    } catch {
      json.content = lift({ content: (json.content ?? []).flatMap(heal) });
    }
  }
  return { content: { ...json, content: json.content ?? [] }, comments };
}
