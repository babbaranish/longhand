import "server-only";
import { createHash } from "node:crypto";
import { type FileHandle, open } from "node:fs/promises";
import { setImmediate as breathe } from "node:timers/promises";
import { promisify } from "node:util";
import { inflateRaw } from "node:zlib";
import type { Node } from "@tiptap/pm/model";
import { z } from "zod";
import type { Comment } from "@/lib/comments/comments";
import { canPlace } from "@/lib/tree";
import { TEXT_KINDS } from "@/lib/types";
import { goalCreate } from "@/lib/validation";
import {
  BadFile, type BookFile, bookFile, bookName, draftFile, draftName, ENTRY_NAME, FORMAT, imageName, type LibraryFile,
  libraryFile, manifestFile, MAX_ENTRIES, MAX_IMAGE, MAX_JSON, MAX_UNPACKED, MAX_ZIP, moreVersionsFile, VERSION, type VersionRecord,
} from "./format";
import { parseJson } from "./json";
import { checkText, type ImageOf } from "./text";

const inflate = promisify(inflateRaw);

const RECORD_DEPTH = 50;
/** Room for the deepest text that text.ts allows, inside a list of versions. */
const TEXT_DEPTH = 200;
const MAX_DIRECTORY = 16 * 1024 * 1024;

type Place = { method: number; packed: number; size: number; at: number };

async function readAt(file: FileHandle, at: number, length: number): Promise<Buffer> {
  const { bytesRead, buffer } = await file.read(Buffer.alloc(length), 0, length, at);
  if (bytesRead !== length) throw new BadFile();
  return buffer;
}

/** The list of entries at the end of a zip. Nothing in it is trusted: names are only ever looked up, never used as paths. */
async function readDirectory(file: FileHandle, fileSize: number): Promise<Map<string, Place>> {
  const tail = await readAt(file, Math.max(0, fileSize - 65_557), Math.min(fileSize, 65_557));
  let end = tail.length - 22;
  while (end >= 0 && tail.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new BadFile("This is not a Longhand file, or it did not arrive complete.");
  const count = tail.readUInt16LE(end + 10);
  const length = tail.readUInt32LE(end + 12);
  const start = tail.readUInt32LE(end + 16);
  if (count > MAX_ENTRIES || length > MAX_DIRECTORY || start + length > fileSize) throw new BadFile();

  const directory = await readAt(file, start, length);
  const places = new Map<string, Place>();
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > length || directory.readUInt32LE(at) !== 0x02014b50) throw new BadFile();
    const next = at + 46 + directory.readUInt16LE(at + 28);
    const name = directory.toString("utf8", at + 46, next);
    const method = directory.readUInt16LE(at + 10);
    const encrypted = (directory.readUInt16LE(at + 8) & 1) === 1;
    if (next > length || places.has(name) || encrypted || (method !== 0 && method !== 8)) throw new BadFile();
    places.set(name, {
      method,
      packed: directory.readUInt32LE(at + 20),
      size: directory.readUInt32LE(at + 24),
      at: directory.readUInt32LE(at + 42),
    });
    at = next + directory.readUInt16LE(at + 30) + directory.readUInt16LE(at + 32);
  }
  if (at !== length) throw new BadFile();
  return places;
}

function check<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new BadFile();
  return parsed.data;
}

/** A .longhand file that has been opened. Every entry is checked against its checksum each time it is read. */
export class Backup {
  private total = { pieces: 0 };

  private constructor(
    private file: FileHandle,
    private fileSize: number,
    private places: Map<string, Place>,
    private manifest: z.output<typeof manifestFile>,
    readonly bookIds: string[],
  ) {}

  get exportedAt(): string {
    return this.manifest.exportedAt;
  }
  has = (name: string): boolean => this.places.has(name);
  hasImage = (id: string): boolean => this.has(imageName(id));
  /** The checksum of an image, which every read is held to. */
  imageSum = (id: string): string | undefined => this.manifest.entries[imageName(id)]?.sha256;
  close = () => this.file.close();

  static async open(path: string): Promise<Backup> {
    const file = await open(path);
    try {
      const { size } = await file.stat();
      if (size > MAX_ZIP) throw new BadFile("This file is larger than 200 MB, which is more than Longhand can read.");
      const places = await readDirectory(file, size);
      const backup = new Backup(file, size, places, { format: FORMAT, version: VERSION, exportedAt: "", entries: {} }, []);
      const json = parseJson(await backup.bytes("manifest.json", MAX_DIRECTORY), RECORD_DEPTH);
      const kind = z.object({ format: z.literal(FORMAT), version: z.number().int().min(1) }).safeParse(json);
      if (!kind.success) throw new BadFile("This is not a Longhand file.");
      if (kind.data.version > VERSION) {
        throw new BadFile("This file was made by a newer version of Longhand. Update Longhand, then try again.");
      }
      backup.manifest = check(manifestFile, json);
      backup.checkNames();
      return backup;
    } catch (error) {
      await file.close();
      throw error;
    }
  }

  /** The zip and its manifest must list the same entries, with known names that belong together. */
  private checkNames() {
    const listed = Object.entries(this.manifest.entries);
    if (listed.length !== this.places.size - 1) throw new BadFile();
    let total = 0;
    for (const [name, { bytes }] of listed) {
      total += bytes;
      if (!this.has(name) || !ENTRY_NAME.test(name) || bytes > (name.endsWith(".webp") ? MAX_IMAGE : MAX_JSON)) throw new BadFile();
      const [, bookId, kind, draft] = name.split("/");
      if (kind === "book.json") this.bookIds.push(bookId);
      if (kind !== "drafts") continue;
      const part = /^(.{36})-(\d+)\.json$/.exec(draft);
      const before = part ? draftName(bookId, part[1], Number(part[2]) - 1) : bookName(bookId);
      if (!this.has(before) || (part && draftName(bookId, part[1], Number(part[2])) !== name)) throw new BadFile();
    }
    if (total > MAX_UNPACKED) throw new BadFile("This file unpacks to more than 1 GB, which is more than Longhand can read.");
  }

  /** Unpacking stops at `max` bytes, whatever the zip says about its size. */
  private async bytes(name: string, max: number): Promise<Buffer> {
    const place = this.places.get(name);
    if (!place) throw new BadFile(name === "manifest.json" ? "This is not a Longhand file." : undefined);
    const header = await readAt(this.file, place.at, 30);
    const at = place.at + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
    if (header.readUInt32LE(0) !== 0x04034b50 || at + place.packed > this.fileSize) throw new BadFile();
    if (place.size > max || (place.method === 0 && place.packed !== place.size)) throw new BadFile();
    const packed = await readAt(this.file, at, place.packed);
    if (place.method === 0) return packed;
    try {
      return await inflate(packed, { maxOutputLength: max });
    } catch {
      throw new BadFile();
    }
  }

  async read(name: string): Promise<Buffer> {
    const { bytes: size, sha256 } = this.manifest.entries[name] ?? {};
    if (!size) throw new BadFile();
    const bytes = await this.bytes(name, size);
    if (bytes.length !== size || createHash("sha256").update(bytes).digest("hex") !== sha256) throw new BadFile();
    return bytes;
  }

  async book(bookId: string): Promise<BookFile> {
    const book = check(bookFile, parseJson(await this.read(bookName(bookId)), RECORD_DEPTH, true));
    if (book.project.id !== bookId) throw new BadFile();
    if (book.project.coverAssetId && !this.hasImage(book.project.coverAssetId)) throw new BadFile();
    const nodes = inOrder(book.nodes);
    const kinds = new Map(nodes.map((node) => [node.id, node.kind]));
    this.checkEntries(book.entries, kinds);
    checkGoals(book.goals, bookId, kinds);
    if (new Set(book.writingDays.map((row) => row.day)).size !== book.writingDays.length) throw new BadFile();
    return { ...book, nodes };
  }

  /** The entries and goals that belong to no book. A file of a single book has none. */
  async library(): Promise<LibraryFile | null> {
    if (!this.has("library.json")) return null;
    const library = check(libraryFile, parseJson(await this.read("library.json"), RECORD_DEPTH, true));
    this.checkEntries(library.entries, new Map());
    checkGoals(library.goals, null, new Map());
    return library;
  }

  /** Every draft of a book, with its text checked. The versions are read only when they are asked for. */
  async *drafts(book: BookFile, imageOf: ImageOf) {
    const bookId = book.project.id;
    const textOf = async (content: unknown) => {
      // Other requests get a turn between two texts.
      await breathe();
      return checkText(content, imageOf, this.total);
    };
    const kinds = new Map(book.nodes.map((node) => [node.id, node.kind]));
    const written = new Set<string>();
    const primary = new Set<string>();
    const prefix = draftName(bookId, "").slice(0, -".json".length);
    for (const name of this.places.keys()) {
      const id = name.slice(prefix.length, -".json".length);
      if (!name.startsWith(prefix) || id.length !== 36) continue;
      const draft = check(draftFile, parseJson(await this.read(name), TEXT_DEPTH));
      const kind = kinds.get(draft.nodeId);
      if (!kind || !TEXT_KINDS.includes(kind)) throw new BadFile();
      if (draft.isPrimary && (draft.deletedAt || primary.has(draft.nodeId))) throw new BadFile();
      written.add(draft.nodeId);
      if (draft.isPrimary) primary.add(draft.nodeId);
      const { content, comments, versions, ...info } = draft;
      yield { ...info, id, text: await textOf(content), comments, versions: this.versions(bookId, id, versions, textOf) };
    }
    if (primary.size !== written.size) throw new BadFile();
  }

  private async *versions(bookId: string, draftId: string, first: VersionRecord[], textOf: (content: unknown) => Promise<Node | null>) {
    let records = first;
    for (let part = 2; ; part++) {
      for (const { content, comments, ...info } of records) {
        yield { ...info, text: await textOf(content), comments: comments as Comment[] };
      }
      const name = draftName(bookId, draftId, part);
      if (!this.has(name)) return;
      records = check(moreVersionsFile, parseJson(await this.read(name), TEXT_DEPTH)).versions;
    }
  }

  private checkEntries(entries: BookFile["entries"], nodes: Map<string, unknown>) {
    for (const { nodeIds, data } of entries) {
      if (nodeIds.some((id) => !nodes.has(id)) || new Set(nodeIds).size !== nodeIds.length) throw new BadFile();
      if (data.portraitAssetId && !this.hasImage(data.portraitAssetId)) throw new BadFile();
    }
  }
}

/** Parents before their children. Refuses a tree with a missing parent, a wrong place or a circle. */
function inOrder(nodes: BookFile["nodes"]): BookFile["nodes"] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  if (byId.size !== nodes.length) throw new BadFile();
  const children = Map.groupBy(nodes, (node) => node.parentId);
  const ordered = [...(children.get(null) ?? [])];
  // The list grows while it is walked. A circle hangs off nothing, so its nodes are never reached.
  for (const node of ordered) ordered.push(...(children.get(node.id) ?? []));
  if (ordered.length !== nodes.length) throw new BadFile();
  for (const { kind, section, parentId } of nodes) {
    const parent = parentId ? byId.get(parentId)! : null;
    if ((parent && parent.section !== section) || !canPlace(kind, parent?.kind ?? null, section)) throw new BadFile();
  }
  return ordered;
}

function checkGoals(goals: BookFile["goals"], projectId: string | null, nodes: Map<string, string>) {
  for (const { kind, title, targetWords, dueOn, nodeId } of goals) {
    check(goalCreate, { kind, title, targetWords, dueOn, nodeId, projectId });
    if (nodeId && !["chapter", "scene"].includes(nodes.get(nodeId) ?? "")) throw new BadFile();
  }
  if (goals.filter((goal) => goal.kind === "book").length > 1) throw new BadFile();
}
