import { describe, expect, it } from "vitest";
import { buildScript, SCRIPT_VERSION } from "@/server/drive/script";
import { FakeGoogle, FOLDER, NO_SCOPE, refusal } from "./google";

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
      expect(fake.post({ secret, action: "list" })).toEqual({ ok: false, error: "secret", status: null, version: SCRIPT_VERSION });
    }
  });

  it("knows four actions and no inherited ones", () => {
    const fake = google();
    expect(ask(fake, { action: "check" })).toEqual({
      ...WORKS, folder: "Novel backups", sharing: "PRIVATE", account: "writer@example.test", session: expect.stringContaining("upload_id="),
    });
    for (const action of ["constructor", "delete", undefined]) expect(ask(fake, { action })).toMatchObject({ error: "action" });
  });

  it("uses a method that makes Google ask for full access, and finds out when it did not get it", () => {
    const text = buildScript(FOLDER, "right-secret");
    // Google documents https://www.googleapis.com/auth/drive as the only access that is enough for createFile.
    expect(text.replace(/^\s*\/\/.*$/gm, "")).toMatch(/DriveApp\.createFile\(/);
    const fake = new FakeGoogle();
    fake.deploy(text.replace(/DriveApp\.createFile\(.*\);/, ""));
    expect(ask(fake, { action: "list" }).ok).toBe(true);
    expect(ask(fake, { action: "check" })).toMatchObject({ ok: false, error: "scope", status: 403 });
    expect(ask(fake, { action: "start", name: "a", mimeType: "text/plain", size: 1 })).toMatchObject({ ok: false, error: "scope" });
  });

  it("opens an upload to check, and makes no file", () => {
    const fake = google();
    ask(fake, { action: "check" });
    expect(fake.uploads.size).toBe(1);
    expect(fake.files).toEqual([]);
  });

  it.each([
    [NO_SCOPE, "scope"],
    [refusal(401, "authError"), "scope"],
    [refusal(403, "accessNotConfigured"), "service"],
    [refusal(403, "storageQuotaExceeded"), "full"],
    [refusal(403, "insufficientFilePermissions"), "readonly"],
    [refusal(403, "dailyLimitExceeded"), "quota"],
    [refusal(403, "userRateLimitExceeded"), "busy"],
    [refusal(503, "backendError"), "busy"],
    [refusal(404, "notFound"), "folder"],
    [refusal(400, "badRequest"), "drive"],
  ])("tells Google's reasons apart: %j", (refused, error) => {
    const fake = google();
    fake.refuseUploads = refused;
    expect(ask(fake, { action: "check" })).toMatchObject({ ok: false, error, status: refused.status });
  });

  it("checks the folder itself", () => {
    const fake = google();
    fake.folder!.capabilities.canAddChildren = false;
    expect(ask(fake, { action: "check" })).toMatchObject({ error: "readonly" });
    fake.folder!.trashed = true;
    expect(ask(fake, { action: "check" })).toMatchObject({ error: "folder" });
    fake.folder = null;
    expect(ask(fake, { action: "check" })).toMatchObject({ error: "folder", status: 404 });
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
