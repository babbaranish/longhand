import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { BadFile } from "@/server/portable/format";
import { Backup } from "@/server/portable/read";
import { docOf, draftOf, lists, nodeOf, pack, paragraph, quotes, save, smallBook } from "./pack";

// Notes how much each entry unpacked to: a file that lies is refused either way, but must not fill the memory first.
const unpacked = vi.hoisted(() => [] as number[]);
vi.mock("node:zlib", async (original) => {
  const zlib = await original<typeof import("node:zlib")>();
  const inflateRaw = (bytes: never, options: never, done?: (error: Error | null, out: Buffer) => void) =>
    zlib.inflateRaw(bytes, options, (error, out) => {
      if (out) unpacked.push(out.length);
      done?.(error, out);
    });
  return { ...zlib, inflateRaw };
});

let folder: string;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "longhand-read-"));
});
afterAll(() => rm(folder, { recursive: true, force: true }));

/** Opens a file and reads everything in it, as the preview does. */
async function readAll(zip: Uint8Array) {
  const backup = await Backup.open(await save(folder, zip));
  try {
    const texts: string[] = [];
    for (const id of backup.bookIds) {
      const book = await backup.book(id);
      for await (const draft of backup.drafts(book, (image) => (backup.hasImage(image) ? image : undefined))) {
        texts.push(draft.text?.textContent ?? "");
        for await (const version of draft.versions) texts.push(version.text?.textContent ?? "");
      }
    }
    await backup.library();
    return texts;
  } finally {
    await backup.close();
  }
}
const refused = (zip: Uint8Array) => expect(readAll(zip)).rejects.toBeInstanceOf(BadFile);

type Small = ReturnType<typeof smallBook>;
function packed(change: (small: Small) => void) {
  const small = smallBook();
  change(small);
  return pack(small.files);
}
const withText = (...content: unknown[]) =>
  packed((small) => (small.files[small.draftFile] = draftOf(small.node.id, { content: docOf(...content) })));
const link = (href: unknown) => withText(paragraph("here", [{ type: "link", attrs: { href } }]));

describe("reading a .longhand file", () => {
  it("reads a good one, with versions that go on in another entry", async () => {
    const version = (text: string) => ({
      kind: "auto", name: null, createdAt: "2026-12-01T10:00:00.000Z", content: docOf(paragraph(text)), comments: [],
    });
    const zip = packed(({ files, draftFile, node }) => {
      files[draftFile] = draftOf(node.id, { versions: [version("old")] });
      files[draftFile.replace(".json", "-2.json")] = { versions: [version("older")] };
    });
    expect(await readAll(zip)).toEqual(["Some words", "old", "older"]);
  });

  it("accepts web and mail links, and a nested list", async () => {
    let list: unknown = paragraph("deep");
    for (let i = 0; i < 20; i++) list = { type: "bulletList", content: [{ type: "listItem", content: [paragraph("x"), list] }] };
    expect(await readAll(withText(list))).toHaveLength(1);
    expect(await readAll(link("https://example.com"))).toEqual(["here"]);
    expect(await readAll(link("mailto:a@example.com"))).toEqual(["here"]);
  });

  it("explains a newer version, and a file of another kind", async () => {
    const { files } = smallBook();
    await expect(readAll(pack({ ...files, "new/thing.json": {} }, { version: 2 }))).rejects.toThrow(/newer version/);
    await expect(readAll(new TextEncoder().encode("hello"))).rejects.toThrow(/not a Longhand file/);
    await expect(readAll(new Uint8Array())).rejects.toBeInstanceOf(BadFile);
    await expect(readAll(zipSync({ "a.txt": new Uint8Array([1]) }))).rejects.toThrow(/not a Longhand file/);
  });

  it("refuses a file that was cut short", async () => {
    const zip = pack(smallBook().files);
    for (const keep of [0.3, 0.8, 0.99]) await refused(zip.slice(0, Math.floor(zip.length * keep)));
  });

  it.each(["../../etc/passwd", "/etc/passwd", "books/../x.json", "images/a.webp", "notes.txt", "__proto__", "books/x/book.json"])(
    "refuses the entry name %s",
    (name) => refused(packed(({ files }) => Object.defineProperty(files, name, { value: { a: 1 }, enumerable: true }))),
  );

  it("refuses drafts without their book and a version entry without its draft", async () => {
    await refused(packed(({ files, bookFile }) => delete files[bookFile]));
    await refused(packed(({ files, draftFile }) => (files[draftFile.replace(".json", "-3.json")] = { versions: [] })));
  });

  it("refuses a wrong checksum and entries that the manifest does not list", async () => {
    const { files, draftFile } = smallBook();
    const good = pack(files);
    const entries = await import("fflate").then(({ unzipSync }) => JSON.parse(Buffer.from(unzipSync(good)["manifest.json"]).toString()).entries);
    const sameLength = { ...files, [draftFile]: JSON.parse(JSON.stringify(files[draftFile]).replace("Some words", "Evil words")) };
    await refused(pack(sameLength, { entries }));
    await refused(pack({ ...files, "library.json": { entries: [], goals: [], preferences: {} } }, { entries }));
  });

  it("stops unpacking a zip bomb, whatever size it claims", async () => {
    const { files, draftFile } = smallBook();
    const bomb = Buffer.alloc(70 * 1024 * 1024, 32);
    await refused(pack({ ...files, [draftFile]: new Uint8Array(bomb) }));

    // Now the manifest and the zip both claim 100 bytes.
    const entries = Object.fromEntries(
      Object.keys(files).map((name) => [name, { bytes: 100, sha256: "0".repeat(64) }]),
    );
    const zip = Buffer.from(pack({ ...files, [draftFile]: new Uint8Array(bomb) }, { entries }));
    for (let at = zip.indexOf("PK\x01\x02", 0, "latin1"); at >= 0; at = zip.indexOf("PK\x01\x02", at + 4, "latin1")) {
      if (zip.readUInt32LE(at + 24) === bomb.length) zip.writeUInt32LE(100, at + 24);
    }
    const backup = await Backup.open(await save(folder, zip));
    expect(unpacked.length).toBeGreaterThan(0);
    unpacked.length = 0;
    await expect(backup.read(draftFile)).rejects.toBeInstanceOf(BadFile);
    expect(unpacked).toEqual([]);
    await backup.close();
  });

  it("refuses more than 1 GB in all before unpacking any of it", async () => {
    const { files } = smallBook();
    for (let i = 0; i < 80; i++) files[`images/${randomUUID()}.webp`] = { a: 1 };
    const entries = Object.fromEntries(
      Object.keys(files).map((name) => [name, { bytes: name.endsWith(".webp") ? 15 * 1024 * 1024 : 100, sha256: "0".repeat(64) }]),
    );
    await expect(readAll(pack(files, { entries }))).rejects.toThrow(/1 GB/);
  });

  it("refuses JSON that is nested too deep", async () => {
    const deep = (levels: number) => Buffer.from(`${"[".repeat(levels)}${"]".repeat(levels)}`);
    await refused(packed(({ files, bookFile }) => (files[bookFile] = new Uint8Array(deep(51)))));
    await refused(packed(({ files, draftFile }) => (files[draftFile] = new Uint8Array(deep(100_000)))));
  });

  it("refuses a tree with a circle, a missing parent or a wrong place", async () => {
    const nodes = (make: (small: Small) => ReturnType<typeof nodeOf>[]) => packed((small) => (small.book.nodes = make(small)));
    await refused(
      nodes(({ node }) => {
        const [a, b] = [randomUUID(), randomUUID()];
        return [node, nodeOf({ id: a, kind: "act", parentId: b }), nodeOf({ id: b, kind: "act", parentId: a })];
      }),
    );
    await refused(nodes(({ node }) => [node, nodeOf({ kind: "act", parentId: node.id })]));
    await refused(nodes(({ node }) => [nodeOf({ ...node, parentId: node.id })]));
    await refused(nodes(({ node }) => [node, nodeOf({ kind: "scene", parentId: randomUUID() })]));
    // A chapter may stand alone, so only the walk from the top notices that its parent is not there.
    await refused(nodes(({ node }) => [node, nodeOf({ parentId: randomUUID() })]));
    await refused(nodes(({ node }) => [node, nodeOf({ kind: "scene" })]));
    await refused(nodes(({ node }) => [node, node]));
  });

  it("refuses ids that point outside the book", async () => {
    const times = { createdAt: "2026-12-20T10:00:00.000Z", updatedAt: "2026-12-20T10:00:00.000Z" };
    const entry = { ...times, kind: "note", title: "", body: "", data: {}, tags: [], pinned: false, nodeIds: [], deletedAt: null };
    const goal = { ...times, kind: "chapter", title: "", targetWords: 5, dueOn: null, nodeId: randomUUID(), pausedAt: null, completedAt: null };
    await refused(packed(({ book }) => book.entries.push({ ...entry, nodeIds: [randomUUID()] })));
    await refused(packed(({ book }) => book.entries.push({ ...entry, data: { portraitAssetId: randomUUID() } })));
    await refused(packed(({ book }) => book.goals.push(goal)));
    await refused(packed(({ book }) => book.goals.push({ ...goal, kind: "weekly", nodeId: null, targetWords: null })));
    await refused(packed(({ book }) => Object.assign(book.project, { coverAssetId: randomUUID() })));
    await refused(packed(({ files, draftFile }) => (files[draftFile] = draftOf(randomUUID()))));
    await refused(withText({ type: "image", attrs: { assetId: randomUUID(), alt: "" } }));
  });

  it("refuses fields that are too long, unknown or of another kind", async () => {
    await refused(packed(({ book }) => (book.project.title = "x".repeat(301))));
    await refused(packed(({ book }) => (book.nodes[0].notes = "x".repeat(20_001))));
    await refused(packed(({ book }) => Object.assign(book.project, { userId: "someone" })));
    await refused(packed(({ book }) => (book.project.status = "published")));
    await refused(packed(({ book }) => book.writingDays.push({ day: "2026-12-01", added: 5, removed: 0 }, { day: "2026-12-01", added: 5, removed: 0 })));
  });

  it("allows the same depth in a chapter and in its versions", async () => {
    const both = (content: unknown) =>
      packed((small) => {
        const version = { kind: "auto", name: null, createdAt: "2026-12-01T10:00:00.000Z", content: docOf(content), comments: [] };
        small.files[small.draftFile] = draftOf(small.node.id, { content: docOf(content), versions: [version] });
      });
    expect(await readAll(both(quotes(90, paragraph("deep"))))).toEqual(["deep", "deep"]);
    expect(await readAll(both(lists(45, paragraph("deep"))))).toHaveLength(2);
    await refused(both(quotes(91, paragraph("deep"))));
  });

  it("refuses names that are empty once they are cleaned, and dates in year 0", async () => {
    const version = { kind: "named", name: "Good", createdAt: "2026-12-01T10:00:00.000Z", content: docOf(paragraph("x")), comments: [] };
    const draft = (fields: Record<string, unknown>) => packed((small) => (small.files[small.draftFile] = draftOf(small.node.id, fields)));
    expect(await readAll(draft({ name: "\0Dark\0er", versions: [version] }))).toHaveLength(2);
    for (const name of ["\0", " \0 ", ""]) {
      await refused(draft({ name }));
      await refused(draft({ versions: [{ ...version, name }] }));
      await refused(packed(({ book }) => (book.project.title = name)));
    }
    await refused(draft({ createdAt: "0000-01-01T00:00:00.000Z" }));
    await refused(packed(({ book }) => book.writingDays.push({ day: "0000-01-01", added: 1, removed: 0 })));
  });

  it("refuses a chapter with two primary drafts, or with none", async () => {
    await refused(packed(({ files, id, node }) => (files[`books/${id}/drafts/${randomUUID()}.json`] = draftOf(node.id))));
    await refused(packed(({ files, draftFile, node }) => (files[draftFile] = draftOf(node.id, { isPrimary: false }))));
  });

  it.each([
    ["a script link", paragraph("here", [{ type: "link", attrs: { href: "javascript:alert(1)" } }])],
    ["a data link", paragraph("here", [{ type: "link", attrs: { href: "data:text/html,x" } }])],
    ["a link without an address", paragraph("here", [{ type: "link" }])],
    ["an unknown mark", paragraph("here", [{ type: "code" }])],
    ["an unknown node", { type: "iframe", attrs: { src: "https://example.com" } }],
    ["an unknown attribute", { type: "paragraph", attrs: { onclick: "x" } }],
    ["a made-up alignment", { type: "paragraph", attrs: { textAlign: "red;background:url(x)" } }],
    ["an address for an image id", { type: "image", attrs: { assetId: "https://example.com/x.png" } }],
    ["text outside a paragraph", { type: "text", text: "loose" }],
    ["a list without items", { type: "bulletList" }],
    ["an object for a text", { type: "paragraph", content: [{ type: "text", text: { a: 1 } }] }],
  ])("refuses %s", (_name, node) => refused(withText(node)));
});
