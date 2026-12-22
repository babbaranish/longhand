import type { JSONContent } from "@tiptap/core";
import { holdsChapters } from "@/lib/tree";
import type { Project, TreeNode } from "@/lib/types";
import { toJSON } from "@/server/manuscript/yjs";
import { getProject } from "@/server/services/projects";
import { getTree } from "@/server/services/nodes";
import { readStates } from "@/server/services/documents";
import { loadAsset } from "@/server/services/assets";

export interface BookImage {
  bytes: Uint8Array;
  width: number;
  height: number;
}

/** A front or back page, or a chapter. Scenes are Tiptap docs: the chapter's own text first, then its child scenes. */
export interface BookChapter {
  id: string;
  kind: "chapter" | "page";
  /** 1 to n across the body, null for pages. */
  number: number | null;
  title: string;
  scenes: JSONContent[];
}

/** An act or a part, which print the same, or the chapters that sit outside both (title null). */
export interface BookPart {
  title: string | null;
  chapters: BookChapter[];
}

export interface Book {
  project: Project;
  front: BookChapter[];
  parts: BookPart[];
  back: BookChapter[];
  images: Map<string, BookImage>;
}

/** Heading text for a chapter or page. Label and title are printed on separate lines by the formats. */
export function chapterHeading(chapter: BookChapter): { label: string | null; title: string | null } {
  const title = chapter.title.trim();
  if (chapter.number === null) return { label: null, title: title || null };
  const repeatsLabel = /^chapter\s+\d+$/i.test(title);
  return { label: `Chapter ${chapter.number}`, title: title && !repeatsLabel ? title : null };
}

export async function loadBook(userId: string, projectId: string): Promise<Book> {
  const [project, tree, states] = await Promise.all([
    getProject(userId, projectId),
    getTree(userId, projectId),
    readStates(userId, projectId),
  ]);
  const contents = new Map<string, JSONContent>();
  for (const [nodeId, state] of states) contents.set(nodeId, toJSON(state));

  const assetIds = new Set<string>(project.coverAssetId ? [project.coverAssetId] : []);
  for (const content of contents.values()) collectAssetIds(content, assetIds);
  const loaded = await Promise.all([...assetIds].map(async (id) => [id, await loadAsset(userId, id)] as const));
  const images = new Map<string, BookImage>();
  for (const [id, image] of loaded) if (image) images.set(id, image);

  return buildBook(project, tree, contents, images);
}

/** Pure: the book's order and numbering from the flat tree and the text of each node. Plot points, summaries, notes and status stay out. */
export function buildBook(
  project: Project,
  tree: TreeNode[],
  contentByNodeId: Map<string, JSONContent>,
  images: Map<string, BookImage>,
): Book {
  const byPosition = (a: TreeNode, b: TreeNode) => a.position - b.position;
  const childrenOf = (id: string) => tree.filter((n) => n.parentId === id).sort(byPosition);

  const toChapter = (node: TreeNode, number: number | null): BookChapter => {
    const scenes: JSONContent[] = [];
    const own = contentByNodeId.get(node.id);
    if (own && hasContent(own)) scenes.push(own);
    for (const child of childrenOf(node.id)) {
      if (child.kind !== "scene") continue;
      const content = contentByNodeId.get(child.id);
      if (content && hasContent(content)) scenes.push(content);
    }
    return {
      id: node.id,
      kind: node.kind === "page" ? "page" : "chapter",
      number,
      title: node.title,
      scenes,
    };
  };

  const roots = (section: TreeNode["section"]) =>
    tree.filter((n) => n.parentId === null && n.section === section).sort(byPosition);

  const parts: BookPart[] = [];
  let loose: BookPart | null = null;
  let number = 0;
  for (const node of roots("body")) {
    if (holdsChapters(node.kind)) {
      loose = null;
      const chapters = childrenOf(node.id)
        .filter((n) => n.kind === "chapter")
        .map((n) => toChapter(n, ++number));
      parts.push({ title: node.title, chapters });
    } else if (node.kind === "chapter") {
      if (!loose) {
        loose = { title: null, chapters: [] };
        parts.push(loose);
      }
      loose.chapters.push(toChapter(node, ++number));
    }
  }

  return {
    project,
    front: roots("front").map((n) => toChapter(n, null)),
    parts,
    back: roots("back").map((n) => toChapter(n, null)),
    images,
  };
}

/**
 * A chapter's scene text in print order, with a scene break between scenes. Same rules as the PDF: no break or blank
 * line at either end, no doubled breaks, and a blank line just before a break is dropped.
 */
export function printBlocks(scenes: JSONContent[]): JSONContent[] {
  const blocks: JSONContent[] = [];
  for (const node of scenes.flatMap((scene) => [{ type: "sceneBreak" }, ...(scene.content ?? [])])) {
    const last = blocks.at(-1);
    if (isGap(node) && (!last || isGap(last) || isBreak(last))) continue;
    if (isBreak(node)) {
      if (last && isGap(last)) blocks.pop();
      if (!blocks.length || isBreak(blocks[blocks.length - 1])) continue;
    }
    blocks.push(node);
  }
  while (blocks.length && (isGap(blocks[blocks.length - 1]) || isBreak(blocks[blocks.length - 1]))) blocks.pop();
  return blocks;
}

const isGap = (node: JSONContent) => node.type === "paragraph" && !node.content?.length;
const isBreak = (node: JSONContent) => node.type === "sceneBreak";

/** A scene with no text, image or scene break is skipped. */
function hasContent(node: JSONContent): boolean {
  if (node.type === "text") return Boolean(node.text?.trim());
  if (node.type === "image" || node.type === "sceneBreak") return true;
  return (node.content ?? []).some(hasContent);
}

function collectAssetIds(node: JSONContent, ids: Set<string>) {
  const assetId = node.attrs?.assetId;
  if (node.type === "image" && typeof assetId === "string") ids.add(assetId);
  for (const child of node.content ?? []) collectAssetIds(child, ids);
}
