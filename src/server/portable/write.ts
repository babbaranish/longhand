import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { type FileHandle, open, rm } from "node:fs/promises";
import { join } from "node:path";
import { and, asc, eq, isNull } from "drizzle-orm";
import { Zip, ZipDeflate, ZipPassThrough } from "fflate";
import type { z } from "zod";
import { db, type Tx } from "@/server/db";
import { documents, documentVersions, entries, goals, links, nodes, preferences, projects, writingDays } from "@/server/db/schema";
import { AppError, notFound } from "@/server/errors";
import { listImages, loadAsset } from "@/server/services/assets";
import { transferFolder } from "./folder";
import {
  type bookFile, bookName, clip, type draftFile, draftName, FORMAT, imageName, type libraryFile, type manifestFile,
  MAX_ENTRIES, MAX_IMAGE, MAX_JSON, MAX_TOTAL_PIECES, MAX_UNPACKED, MAX_ZIP, SPLIT_AT, SPLIT_AT_ITEMS, VERSION,
} from "./format";
import { countItems } from "./json";
import { readText } from "./text";

type In<T extends z.ZodType> = z.input<T>;

const CHUNK = 1024 * 1024;

/** Writes a zip to disk piece by piece, with a checksum and size for each entry. */
class ZipFile {
  readonly entries: In<typeof manifestFile>["entries"] = {};
  bytes = 0;
  private unpacked = 0;
  private count = 0;
  private total = { pieces: 0 };
  private hash = createHash("sha256");
  private waiting: Uint8Array[] = [];
  private zip = new Zip((error, data) => {
    if (error) throw error;
    this.waiting.push(data);
  });

  constructor(
    private file: FileHandle,
    private tooBig: () => AppError,
  ) {}

  /** One entry at a time: the one before must have ended. */
  start(name: string, max = MAX_JSON) {
    const entry = max === MAX_IMAGE ? new ZipPassThrough(name) : new ZipDeflate(name, { level: 6 });
    const hash = createHash("sha256");
    let size = 0;
    if (++this.count > MAX_ENTRIES) throw this.tooBig();
    this.zip.add(entry);
    return {
      size: () => size,
      write: async (data: string | Uint8Array) => {
        const bytes = typeof data === "string" ? Buffer.from(data) : data;
        size += bytes.byteLength;
        this.unpacked += bytes.byteLength;
        if (size > max || this.unpacked > MAX_UNPACKED) throw this.tooBig();
        hash.update(bytes);
        // In pieces, so that other requests get a turn while a long text is packed.
        for (let from = 0; from < bytes.byteLength; from += CHUNK) {
          entry.push(new Uint8Array(bytes.subarray(from, from + CHUNK)));
          await this.flush();
        }
      },
      end: async () => {
        entry.push(new Uint8Array(), true);
        this.entries[name] = { bytes: size, sha256: hash.digest("hex") };
        await this.flush();
      },
    };
  }

  /** A stored text, ready for a record. */
  text(state: Uint8Array, images: Images) {
    const text = readText(state, images.use, this.total);
    if (this.total.pieces > MAX_TOTAL_PIECES) throw this.tooBig();
    return text;
  }

  async add(name: string, data: string | Uint8Array, max?: number) {
    const entry = this.start(name, max);
    await entry.write(data);
    await entry.end();
  }

  async finish() {
    this.zip.end();
    await this.flush();
    return { bytes: this.bytes, sha256: this.hash.digest("hex") };
  }

  private async flush() {
    for (const piece of this.waiting.splice(0)) {
      this.bytes += piece.byteLength;
      if (this.bytes > MAX_ZIP) throw this.tooBig();
      this.hash.update(piece);
      await this.file.writeFile(piece);
    }
  }
}

const iso = (date: Date | null) => date?.toISOString() ?? null;
const times = (row: { createdAt: Date; updatedAt: Date }) => ({
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

/** The images that exist, and the ones a file needs so far. */
export class Images {
  readonly needed = new Set<string>();
  constructor(private existing: Set<string>) {}
  use = (id: string): boolean => {
    if (!this.existing.has(id)) return false;
    this.needed.add(id);
    return true;
  };
}

async function entryRecords(tx: Tx, userId: string, projectId: string | null, images: Images) {
  const mine = and(eq(entries.userId, userId), projectId ? eq(entries.projectId, projectId) : isNull(entries.projectId));
  const rows = await tx.select().from(entries).where(mine).orderBy(asc(entries.createdAt), asc(entries.id));
  const linked = await tx
    .select({ entryId: links.entryId, nodeId: links.nodeId })
    .from(links)
    .innerJoin(entries, eq(entries.id, links.entryId))
    .where(mine);
  const nodeIds = Map.groupBy(linked, (link) => link.entryId);
  return rows.map((row): In<typeof bookFile>["entries"][number] => {
    const { portraitAssetId, ...data } = row.data;
    return {
      ...times(row),
      kind: row.kind,
      title: row.title,
      body: row.body,
      data: { ...data, ...(portraitAssetId && images.use(portraitAssetId) && { portraitAssetId }) },
      tags: row.tags,
      pinned: row.pinned,
      nodeIds: (nodeIds.get(row.id) ?? []).map((link) => link.nodeId),
      deletedAt: iso(row.deletedAt),
    };
  });
}

async function goalRecords(tx: Tx, userId: string, projectId: string | null): Promise<In<typeof bookFile>["goals"]> {
  const rows = await tx
    .select()
    .from(goals)
    .where(and(eq(goals.userId, userId), projectId ? eq(goals.projectId, projectId) : isNull(goals.projectId), isNull(goals.deletedAt)))
    .orderBy(asc(goals.createdAt), asc(goals.id));
  return rows.map((row) => ({
    ...times(row),
    kind: row.kind,
    title: row.title,
    targetWords: row.targetWords,
    dueOn: row.dueOn,
    nodeId: row.nodeId,
    pausedAt: iso(row.pausedAt),
    completedAt: iso(row.completedAt),
  }));
}

/** A book without its texts. */
export async function bookRecord(tx: Tx, userId: string, project: typeof projects.$inferSelect, images: Images): Promise<In<typeof bookFile>> {
  const tree = await tx.select().from(nodes).where(eq(nodes.projectId, project.id)).orderBy(asc(nodes.position), asc(nodes.id));
  const days = await tx
    .select()
    .from(writingDays)
    .where(and(eq(writingDays.userId, userId), eq(writingDays.projectId, project.id)))
    .orderBy(asc(writingDays.day));
  return {
    project: {
      ...times(project),
      id: project.id,
      sourceId: project.sourceId,
      title: project.title,
      subtitle: project.subtitle,
      description: project.description,
      synopsis: project.synopsis,
      type: project.type,
      genre: project.genre,
      status: project.status,
      cloth: project.cloth,
      targetWords: project.targetWords,
      coverAssetId: project.coverAssetId && images.use(project.coverAssetId) ? project.coverAssetId : null,
      frontMatter: project.frontMatter,
      lastOpenedAt: iso(project.lastOpenedAt),
      archivedAt: iso(project.archivedAt),
      deletedAt: iso(project.deletedAt),
    },
    nodes: tree.map((node) => ({
      ...times(node),
      id: node.id,
      parentId: node.parentId,
      section: node.section,
      kind: node.kind,
      // A copied chapter can have a title just over the limit that the reader checks.
      title: clip(node.title, 300),
      description: node.description,
      notes: node.notes,
      status: node.status,
      position: node.position,
      deletedAt: iso(node.deletedAt),
    })),
    entries: await entryRecords(tx, userId, project.id, images),
    goals: await goalRecords(tx, userId, project.id),
    writingDays: days.map((row) => ({ day: row.day, added: row.wordsAdded, removed: row.wordsRemoved })),
  };
}

async function writeBook(tx: Tx, zip: ZipFile, userId: string, project: typeof projects.$inferSelect, images: Images) {
  await zip.add(bookName(project.id), JSON.stringify(await bookRecord(tx, userId, project, images)));

  const drafts = await tx
    .select({ id: documents.id })
    .from(documents)
    .innerJoin(nodes, eq(nodes.id, documents.nodeId))
    .where(eq(nodes.projectId, project.id))
    .orderBy(asc(documents.createdAt), asc(documents.id));
  for (const { id } of drafts) await writeDraft(tx, zip, project.id, id, images);
}

/** One text at a time, so that a long history never has to fit in memory. */
async function writeDraft(tx: Tx, zip: ZipFile, projectId: string, draftId: string, images: Images) {
  const [draft] = await tx.select().from(documents).where(eq(documents.id, draftId));
  const head: Omit<In<typeof draftFile>, "versions"> = {
    ...times(draft),
    nodeId: draft.nodeId,
    name: draft.name,
    isPrimary: draft.isPrimary,
    deletedAt: iso(draft.deletedAt),
    ...zip.text(draft.state, images),
  };
  const start = Buffer.from(`${JSON.stringify(head).slice(0, -1)},"versions":[`);
  let items = countItems(start);
  let part = 1;
  let entry = zip.start(draftName(projectId, draftId));
  await entry.write(start);

  const versions = await tx
    .select({ id: documentVersions.id })
    .from(documentVersions)
    .where(eq(documentVersions.documentId, draftId))
    .orderBy(asc(documentVersions.createdAt), asc(documentVersions.id));
  let comma = "";
  for (const { id } of versions) {
    const [row] = await tx.select().from(documentVersions).where(eq(documentVersions.id, id));
    const version: In<typeof draftFile>["versions"][number] = {
      kind: row.kind,
      name: row.name,
      createdAt: row.createdAt.toISOString(),
      ...zip.text(row.state, images),
    };
    const json = Buffer.from(JSON.stringify(version));
    const more = countItems(json) + 1;
    if (entry.size() + json.byteLength > SPLIT_AT || items + more > SPLIT_AT_ITEMS) {
      items = 0;
      await entry.write("]}");
      await entry.end();
      entry = zip.start(draftName(projectId, draftId, ++part));
      await entry.write('{"versions":[');
      comma = "";
    }
    if (comma) await entry.write(comma);
    await entry.write(json);
    items += more;
    comma = ",";
  }
  await entry.write("]}");
  await entry.end();
}

/** One statement after another in one snapshot, so the file is the library as it was at one moment. */
async function writeLibrary(tx: Tx, zip: ZipFile, userId: string, projectId: string | null) {
  const images = new Images(await listImages(tx, userId));
  const books = await tx
    .select()
    .from(projects)
    .where(and(eq(projects.userId, userId), projectId ? and(eq(projects.id, projectId), isNull(projects.deletedAt)) : undefined))
    .orderBy(asc(projects.createdAt), asc(projects.id));
  if (projectId && books.length === 0) throw notFound("This book");
  for (const book of books) await writeBook(tx, zip, userId, book, images);

  if (!projectId) {
    const [prefs] = await tx.select({ data: preferences.data }).from(preferences).where(eq(preferences.userId, userId));
    const library: In<typeof libraryFile> = {
      entries: await entryRecords(tx, userId, null, images),
      goals: await goalRecords(tx, userId, null),
      preferences: { ...prefs?.data },
    };
    await zip.add("library.json", JSON.stringify(library));
  }
  return { title: projectId ? books[0].title : "Longhand library", images: images.needed };
}

/**
 * Saves one book, or with no projectId the whole library, deleted books included, as a .longhand file in the writer's
 * transfer folder. The caller deletes the file. A file left behind is cleared away after a day.
 */
export async function buildBackup(
  userId: string,
  { projectId }: { projectId: string | null },
): Promise<{ name: string; path: string; bytes: number; sha256: string }> {
  const path = join(await transferFolder(userId), `${randomUUID()}.backup`);
  const file = await open(path, "wx", 0o600);
  try {
    const zip = new ZipFile(
      file,
      () =>
        new AppError(
          "too_large",
          projectId
            ? "This book is larger than one Longhand file can hold."
            : "Your library is larger than one Longhand file can hold. Save each book on its own instead.",
        ),
    );
    const { title, images } = await db().transaction((tx) => writeLibrary(tx, zip, userId, projectId), {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    });
    for (const id of images) {
      const image = await loadAsset(userId, id);
      if (!image) throw new Error("an image disappeared during a backup");
      await zip.add(imageName(id), image.bytes, MAX_IMAGE);
    }
    const exportedAt = new Date().toISOString();
    const manifest: In<typeof manifestFile> = { format: FORMAT, version: VERSION, exportedAt, entries: { ...zip.entries } };
    await zip.add("manifest.json", JSON.stringify(manifest));
    const name = clip(title, 100).replace(/[\p{Cc}\p{Cs}\\/:*?"<>|]/gu, " ").trim() || "Untitled";
    return { name: `${name} ${exportedAt.slice(0, 10)}.longhand`, path, ...(await zip.finish()) };
  } catch (error) {
    await rm(path, { force: true });
    throw error;
  } finally {
    await file.close();
  }
}
