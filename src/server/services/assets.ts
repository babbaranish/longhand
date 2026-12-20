import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import type { Asset, AssetMime } from "@/lib/types";
import { uuid } from "@/lib/validation";
import { db, schema } from "../db";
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
  const path = assetPath(id);
  // The file goes first so the row never points at nothing. A failed insert removes the file again.
  await writeFileAtomic(path, image.bytes);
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
    await rm(path, { force: true });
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
