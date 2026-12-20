import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Keeps the database out of these tests: createAsset and readAsset are not exercised here.
vi.mock("@/server/services/projects", () => ({ getProject: vi.fn() }));

// Loaded after DATA_DIR is set, because env() reads and caches the settings on first use.
let processImage: typeof import("@/server/services/assets").processImage;
let assetPath: typeof import("@/server/services/assets").assetPath;
let dataDir: string;

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "longhand-assets-"));
  Object.assign(process.env, {
    DATABASE_URL: "postgres://localhost:5432/unused",
    AUTH_SECRET: "x".repeat(32),
    SETUP_CODE: "y".repeat(20),
    DATA_DIR: dataDir,
  });
  ({ processImage, assetPath } = await import("@/server/services/assets"));
});

afterAll(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

const photo = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#c84" } })
    .jpeg()
    .toBuffer();

describe("processImage", () => {
  it("resizes to fit inside 2400 by 2400 without enlarging, and converts to webp", async () => {
    const big = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: "#48c" } })
      .png()
      .toBuffer();
    const shrunk = await processImage(big);
    expect(shrunk).toMatchObject({ width: 2400, height: 1800 });
    expect((await sharp(shrunk.bytes).metadata()).format).toBe("webp");

    const small = await processImage(await photo(300, 200));
    expect(small).toMatchObject({ width: 300, height: 200 });
  });

  it("applies the EXIF orientation before measuring", async () => {
    const rotated = await sharp({ create: { width: 300, height: 100, channels: 3, background: "#383" } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const image = await processImage(rotated);
    expect(image).toMatchObject({ width: 100, height: 300 });
    expect((await sharp(image.bytes).metadata()).orientation).toBeUndefined();
  });

  it("strips EXIF metadata such as GPS and camera make", async () => {
    const tagged = await sharp({ create: { width: 200, height: 200, channels: 3, background: "#777" } })
      .withExifMerge({ IFD0: { Make: "Longhand probe camera" } })
      .jpeg()
      .toBuffer();
    expect((await sharp(tagged).metadata()).exif).toBeDefined();

    const { bytes } = await processImage(tagged);
    const out = await sharp(bytes).metadata();
    expect(out.exif).toBeUndefined();
    expect(Buffer.from(bytes).includes("Longhand probe camera")).toBe(false);
  });

  const tiny = { create: { width: 20, height: 20, channels: 3 as const, background: "#fff" } };

  it.each([
    ["jpeg", () => photo(20, 20)],
    ["png", () => sharp(tiny).png().toBuffer()],
    ["gif", () => sharp(tiny).gif().toBuffer()],
    ["webp", () => sharp(tiny).webp().toBuffer()],
    ["avif", () => sharp(tiny).avif().toBuffer()],
  ])("accepts %s", async (_name, make) => {
    await expect(processImage(await make())).resolves.toMatchObject({ width: 20, height: 20 });
  });

  it("refuses SVG, with the SVG loader itself switched off", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
    await expect(sharp(svg).metadata()).rejects.toThrow();
    await expect(processImage(svg)).rejects.toMatchObject({ code: "invalid" });
  });

  it("refuses TIFF, with the TIFF loader switched off", async () => {
    const tiff = await photo(40, 40).then((jpeg) => sharp(jpeg).tiff().toBuffer());
    await expect(sharp(tiff).metadata()).rejects.toThrow();
    await expect(processImage(tiff)).rejects.toMatchObject({ code: "invalid" });
  });

  it("refuses PDF", async () => {
    await expect(processImage(Buffer.from("%PDF-1.4\n%%EOF\n"))).rejects.toMatchObject({ code: "invalid" });
  });

  it("refuses HTML renamed as an image", async () => {
    const html = Buffer.from("<!doctype html><script>alert(1)</script>");
    await expect(processImage(html)).rejects.toMatchObject({
      code: "invalid",
      message: "That file is not an image Longhand can read. Use a JPEG, PNG, WebP, GIF, AVIF or HEIC file.",
    });
  });

  it("refuses a truncated file", async () => {
    const whole = await photo(800, 600);
    await expect(processImage(whole.subarray(0, Math.floor(whole.length / 2)))).rejects.toMatchObject({ code: "invalid" });
  });

  it("refuses an image above the pixel limit", async () => {
    const huge = await sharp({ create: { width: 8000, height: 7000, channels: 3, background: "#fff" } })
      .png()
      .toBuffer();
    await expect(processImage(huge)).rejects.toMatchObject({ code: "invalid" });
  });
});

describe("assetPath", () => {
  const id = "3f2b8c9e-1d4a-4b6f-8e2a-9c7d5e1f0a42";

  it("places the file under DATA_DIR/assets, sharded by the first two characters", () => {
    expect(assetPath(id)).toBe(join(dataDir, "assets", "3f", `${id}.webp`));
  });

  it("refuses traversal and non-UUID ids", () => {
    for (const bad of ["../secret", `../${id}`, `${id}/../../x`, "not-a-uuid", "", "%2e%2e%2f"]) {
      expect(() => assetPath(bad)).toThrow("could not be found");
    }
  });
});
