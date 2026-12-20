import { describe, expect, it } from "vitest";
import { buildScript, SCRIPT_VERSION } from "@/server/drive/script";
import { FakeGoogle, FOLDER } from "./google";

const google = () => {
  const fake = new FakeGoogle();
  fake.deployWith("right-secret");
  return fake;
};
const ask = (fake: FakeGoogle, question: object) => fake.post({ secret: "right-secret", ...question });
const WORKS = { ok: true, version: SCRIPT_VERSION };

describe("the script in the writer's Google account", () => {
  it("does nothing without the password", () => {
    const fake = google();
    for (const secret of ["wrong", "", undefined, null, ["right-secret", "x"]]) {
      expect(fake.post({ secret, action: "list" })).toEqual({ ok: false, error: "secret" });
    }
  });

  it("knows four actions and no inherited ones", () => {
    const fake = google();
    expect(ask(fake, { action: "check" })).toEqual({ ...WORKS, folder: "Novel backups", sharing: "PRIVATE" });
    for (const action of ["constructor", "delete", undefined]) expect(ask(fake, { action })).toMatchObject({ error: "action" });
  });

  it("lists only what is in the folder", () => {
    const fake = google();
    fake.add("in.txt", Buffer.from("a"));
    fake.add("out.txt", Buffer.from("a"), { parents: ["another-folder"] });
    fake.add("bin.txt", Buffer.from("a"), { trashed: true });
    expect((ask(fake, { action: "list" }).files as { name: string }[]).map((file) => file.name)).toEqual(["in.txt"]);
  });

  it("reads no file from outside the folder, from the bin, or by an id that is not one", () => {
    const fake = google();
    const outside = fake.add("out.txt", Buffer.from("private"), { parents: ["another-folder"] });
    const binned = fake.add("bin.txt", Buffer.from("old"), { trashed: true });
    for (const id of [outside.id, binned.id, "../about?x=12345", "", undefined]) {
      expect(ask(fake, { action: "read", id })).toMatchObject({ ok: false, error: "not_found" });
    }
  });

  it("reads a file in pieces, an empty one, and a Google document as Word", () => {
    const fake = google();
    const bytes = Buffer.alloc(4 * 1024 * 1024 + 3, 7);
    const large = fake.add("a.longhand", bytes);
    const first = ask(fake, { action: "read", id: large.id, from: 0 });
    expect(first).toMatchObject({ ...WORKS, next: 4 * 1024 * 1024, size: bytes.length });
    expect(ask(fake, { action: "read", id: large.id, from: first.next })).toMatchObject({ data: "BwcH", next: null });
    expect(ask(fake, { action: "read", id: fake.add("b.txt", Buffer.alloc(0)).id })).toMatchObject({ data: "", next: null });
    const doc = fake.add("Notes", Buffer.from("word"), { mimeType: "application/vnd.google-apps.document" });
    expect(ask(fake, { action: "read", id: doc.id })).toMatchObject({ size: 4, sha256: null, next: null });
    for (const from of [-1, 1.5, 1e9, "x"]) expect(ask(fake, { action: "read", id: large.id, from }).ok).toBe(false);
  });

  it("takes nothing but plain ids into its code", () => {
    expect(() => buildScript('x"; evil(); "', "secret")).toThrow();
    expect(() => buildScript(FOLDER, "a$b")).toThrow();
    const text = buildScript(FOLDER, "abc-123_x");
    expect(text).toContain(`const SECRET = "abc-123_x";`);
    expect(text).not.toMatch(/_HERE/);
    expect(text).not.toContain("\u2014");
  });
});
