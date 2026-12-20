import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import type { Asset, AssetMime } from "@/lib/types";
import { uuid } from "@/lib/validation";
import { db, schema, type Tx } from "../db";
import { env } from "../env";
import { AppError, notFound } from "../errors";
import { getProject } from "./projects";

const MAX_EDGE = 2400;
const MAX_PIXELS = 50_000_000;
const ACCEPTED_FORMATS = new Set(["jpeg", "png", "webp", "gif", "avif", "heif"]);
const UNREADABLE =
  "That file is not an image Longhand can read. Use a JPEG, PNG, WebP, GIF, AVIF or HEIC file.";
const IMAGE = "That image";

// Switch off every libvips decoder, then re-enable only the accepted formats. A hostile SVG, TIFF or PDF then
// never reaches its native parser, not even for metadata(). Process-wide: export images are WebP, so they still decode.
sharp.block({ operation: ["VipsForeignLoad"] });
sharp.unblock({
  operation: [
    "VipsForeignLoadJpegBuffer",
    "VipsForeignLoadJpegFile",
    "VipsForeignLoadPngBuffer",
    "VipsForeignLoadPngFile",
    "VipsForeignLoadWebpBuffer",
    "VipsForeignLoadWebpFile",
    "VipsForeignLoadNsgifBuffer",
    "VipsForeignLoadNsgifFile",
    "VipsForeignLoadHeifBuffer",
    "VipsForeignLoadHeifFile",
  ],
});

const isId = (id: string) => uuid.safeParse(id).success;

/**
 * Decodes, rotates, shrinks and re-encodes. Re-encoding drops every metadata block,
 * so GPS positions in a phone photo never reach storage. Only the first frame of an animation is kept.
 */
export async function processImage(bytes: Uint8Array): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  try {
    const image = sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "error" });
    const { format } = await image.metadata();
    if (!format || !ACCEPTED_FORMATS.has(format)) throw new AppError("invalid", UNREADABLE);
    const { data, info } = await image
      .rotate()
      .resize(MAX_EDGE, MAX_EDGE, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 85 })
      .toBuffer({ resolveWithObject: true });
    return { bytes: new Uint8Array(data), width: info.width, height: info.height };
  } catch {
    throw new AppError("invalid", UNREADABLE);
  }
}

const PICTURE_CHUNKS = new Set(["VP8 ", "VP8L", "VP8X", "ALPH"]);

/** Whether a WebP holds one picture and nothing else: no EXIF, XMP, animation or bytes after the end. */
function isPlainWebp(bytes: Uint8Array): boolean {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => file.toString("latin1", at, at + 4);
  if (file.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WEBP" || file.readUInt32LE(4) + 8 !== file.length) return false;
  let at = 12;
  while (at + 8 <= file.length) {
    if (!PICTURE_CHUNKS.has(tag(at))) return false;
    const size = file.readUInt32LE(at + 4);
    at += 8 + size + (size % 2);
  }
  return at === file.length;
}

/** For an image from a Longhand file: kept as it is when Longhand made it, so that it never loses quality, else processed. */
export async function processSavedImage(bytes: Uint8Array): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  if (isPlainWebp(bytes)) {
    try {
      const { width, height } = await sharp(bytes, { limitInputPixels: MAX_PIXELS }).metadata();
      if (width <= MAX_EDGE && height <= MAX_EDGE) {
        // Decoded in full, because the header alone does not prove that there is a picture.
        await sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "error" }).raw().toBuffer();
        return { bytes, width, height };
      }
    } catch {
      throw new AppError("invalid", UNREADABLE);
    }
  }
  return processImage(bytes);
}

/** The id becomes a file path, so only a UUID is accepted and the result must stay inside the asset folder. */
export function assetPath(id: string): string {
  if (!isId(id)) throw notFound(IMAGE);
  const root = resolve(env().DATA_DIR, "assets");
  const file = resolve(root, id.slice(0, 2), `${id}.webp`);
  if (!file.startsWith(root + sep)) throw new Error("asset path escaped the asset folder");
  return file;
}

async function writeFileAtomic(path: string, bytes: Uint8Array) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temp, "wx", 0o600);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

export const storeImage = (id: string, bytes: Uint8Array) => writeFileAtomic(assetPath(id), bytes);
export const removeImage = (id: string) => rm(assetPath(id), { force: true });

/** The ids of the writer's images whose file is there. */
export async function listImages(tx: Tx, userId: string): Promise<Set<string>> {
  const rows = await tx.select({ id: schema.assets.id }).from(schema.assets).where(eq(schema.assets.userId, userId));
  return new Set(rows.map((row) => row.id).filter((id) => existsSync(assetPath(id))));
}

async function ownedRow(userId: string, assetId: string) {
  if (!isId(assetId)) return undefined;
  const [row] = await db()
    .select()
    .from(schema.assets)
    .where(and(eq(schema.assets.id, assetId), eq(schema.assets.userId, userId)))
    .limit(1);
  return row;
}

async function fileBytes(assetId: string): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    return new Uint8Array(await readFile(assetPath(assetId)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function createAsset(
  userId: string,
  input: { projectId: string | null; bytes: Uint8Array },
): Promise<Asset> {
  if (input.projectId) await getProject(userId, input.projectId);
  const image = await processImage(input.bytes);
  const id = randomUUID();
  // The file goes first so the row never points at nothing. A failed insert removes the file again.
  await storeImage(id, image.bytes);
  try {
    await db()
      .insert(schema.assets)
      .values({
        id,
        userId,
        projectId: input.projectId,
        mime: "image/webp",
        bytes: image.bytes.byteLength,
        width: image.width,
        height: image.height,
      });
  } catch (error) {
    await removeImage(id);
    throw error;
  }
  return { id, url: `/api/assets/${id}`, width: image.width, height: image.height };
}

export async function readAsset(
  userId: string,
  assetId: string,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; mime: AssetMime }> {
  const row = await ownedRow(userId, assetId);
  if (!row) throw notFound(IMAGE);
  const bytes = await fileBytes(assetId);
  if (!bytes) throw notFound(IMAGE);
  return { bytes, mime: row.mime };
}

/** For export: a missing image is skipped by the caller instead of failing the whole book. */
export async function loadAsset(
  userId: string,
  assetId: string,
): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  const row = await ownedRow(userId, assetId);
  if (!row) return null;
  const bytes = await fileBytes(assetId);
  return bytes ? { bytes, width: row.width, height: row.height } : null;
}
