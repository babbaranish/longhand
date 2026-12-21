import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dir = await mkdtemp(join(tmpdir(), "longhand-drive-"));
vi.mock("@/server/env", () => ({ env: () => ({ DATA_DIR: dir, AUTH_SECRET: "only-for-tests-".repeat(3) }) }));

import { checkFolder, DriveError, listFolder, startUpload, upload } from "@/server/drive/client";
import { download } from "@/server/drive/files";
import { SCRIPT_VERSION } from "@/server/drive/script";
import { lockSecret, newSecret, unlockSecret } from "@/server/drive/secret";
import { FakeGoogle, html, NO_SCOPE, refusal, SCRIPT_URL, sha256 } from "./google";

const access = { scriptUrl: SCRIPT_URL, secret: "right-secret" };
const waits: number[] = [];
const waiting = { wait: async (ms: number) => void waits.push(ms) };
let google: FakeGoogle;

beforeEach(() => {
  google = new FakeGoogle();
  google.deployWith(access.secret);
  waits.length = 0;
  vi.stubGlobal("fetch", google.fetch);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(join(dir, "transfers"), { recursive: true, force: true });
});

describe("asking the script", () => {
  it("follows the redirect without sending the password along", async () => {
    expect(await checkFolder(access)).toEqual({ folder: "Novel backups", sharing: "PRIVATE", account: "writer@example.test" });
    expect(google.requests.map(({ method, url }) => [method, new URL(url).host])).toEqual([
      ["POST", "script.google.com"],
      ["GET", "script.googleusercontent.com"],
    ]);
    expect(google.requests[0].url).not.toContain(access.secret);
    expect(google.requests[1].url + google.requests[1].body).not.toContain(access.secret);
  });

  const redirect = (Location: string) => new Response(null, { status: 302, headers: { Location } });
  it.each([
    ["a wrong password", null, "older password"],
    ["an error page with status 200", () => html("Script function not found"), "did not answer the way"],
    ["a removed script", () => html("not found", 404), "knows no script"],
    ["a sign-in page", () => redirect("https://accounts.google.com/ServiceLogin?x=1"), "to “Anyone”"],
    ["a redirect into the home network", () => redirect("http://192.168.0.1/"), "did not answer the way"],
    ["a redirect back to the script", () => redirect(SCRIPT_URL), "did not answer the way"],
    ["redirects without end", () => redirect("https://script.googleusercontent.com/again"), "did not answer the way"],
    ["JSON that is not ours", () => Response.json({ hello: 1 }), "did not answer the way"],
    ["another version of the script", () => Response.json({ ok: true, version: 99 }), "newer version"],
    ["the first script", () => Response.json({ ok: true, version: 1, folder: "a", sharing: "PRIVATE" }), "Copy the script again"],
    ["a refusal by the first script", () => Response.json({ ok: false, error: "drive", status: 403 }), "Copy the script again"],
    ["an upload that would go elsewhere", () => Response.json({ ok: true, version: SCRIPT_VERSION, folder: "a", sharing: "PRIVATE", account: "", session: "https://evil.example/" }), "did not answer the way"],
    ["an answer without an end", () => new Response(Buffer.alloc(17 * 1024 * 1024, 32)), "did not answer the way"],
    ["a busy Google", () => html("busy", 503), "busy"],
    ["no connection", () => { throw new TypeError(`fetch failed ${SCRIPT_URL}`); }, "can't be reached"],
  ] as [string, (() => Response) | null, string][])("explains %s", async (_, answer, words) => {
    google.intercept = answer;
    const error = await checkFolder(answer ? access : { ...access, secret: "old" }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DriveError);
    expect((error as Error).message).toContain(words);
    expect((error as Error).message).not.toContain("AKfycb");
    expect(google.requests.length).toBeLessThanOrEqual(5);
  });
});

describe("checking that files can be saved", () => {
  it.each([
    [NO_SCOPE, "allowAccess"],
    [refusal(403, "accessNotConfigured"), "Drive API is not turned on"],
    [refusal(403, "storageQuotaExceeded"), "storage is full"],
    [refusal(403, "insufficientFilePermissions"), "may not add files"],
    [refusal(403, "dailyLimitExceeded"), "tomorrow"],
    [refusal(404, "notFound"), "can't find the folder"],
    [refusal(400, "badRequest"), "(error 400)"],
  ])("fails with what to do: %j", async (refused, words) => {
    google.refuseUploads = refused;
    await expect(checkFolder(access)).rejects.toThrow(words);
  });

  it("calls only a busy Google worth another try", async () => {
    google.refuseUploads = refusal(403, "userRateLimitExceeded");
    await expect(checkFolder(access)).rejects.toMatchObject({ retry: true, message: expect.stringContaining("busy") });
    google.refuseUploads = NO_SCOPE;
    await expect(checkFolder(access)).rejects.toMatchObject({ retry: false });
  });
});

describe("uploading", () => {
  const MB = 1024 * 1024;
  const bytes = Buffer.alloc(9 * MB + 5, "longhand ");
  const progress: number[] = [];

  async function send() {
    progress.length = 0;
    const path = join(dir, "file");
    await writeFile(path, bytes);
    const url = await startUpload(access, { name: "a.longhand", mimeType: "application/zip", size: bytes.length });
    return upload(url, { path, size: bytes.length }, async (done) => void progress.push(done), waiting);
  }
  const onPut = (act: (count: number, url: URL, init: RequestInit) => Promise<Response | undefined> | Response | undefined) => {
    let count = 0;
    google.intercept = (url, init) => (init.method === "PUT" ? act(++count, url, init) : undefined);
  };

  it("sends every byte in pieces and returns Google's checksum", async () => {
    expect(await send()).toMatchObject({ sha256Checksum: sha256(bytes) });
    expect(google.files[0].bytes.equals(bytes)).toBe(true);
    expect(progress).toEqual([4 * MB, 8 * MB]);
  });

  it("goes on from what arrived after the connection broke", async () => {
    onPut((count) => {
      if (count === 2 || count === 3) throw new TypeError("fetch failed");
      return undefined;
    });
    expect(await send()).toMatchObject({ sha256Checksum: sha256(bytes) });
    expect(waits).toHaveLength(2);
    expect(waits[1]).toBeGreaterThan(waits[0]);
    const ranges = google.requests.filter(({ method }) => method === "PUT").length;
    expect(ranges).toBe(6); // three pieces, two that failed, one question
  });

  it("notices that the last piece had arrived although its answer was lost", async () => {
    const real = google.fetch;
    let lost = false;
    vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
      const answer = await real(input, init);
      if (init?.method === "PUT" && answer.status === 200 && !lost) {
        lost = true;
        throw new TypeError("terminated");
      }
      return answer;
    });
    expect(await send()).toMatchObject({ sha256Checksum: sha256(bytes) });
    expect(google.files).toHaveLength(1);
  });

  it("goes back when Google kept less than was sent", async () => {
    onPut((count) => {
      if (count !== 2) return undefined;
      for (const one of google.uploads.values()) one.got = one.got.subarray(0, 256 * 1024);
      return new Response("", { status: 503 });
    });
    expect(await send()).toMatchObject({ sha256Checksum: sha256(bytes) });
  });

  it("gives up after a while instead of trying for ever", async () => {
    onPut(() => {
      throw new TypeError("fetch failed");
    });
    await expect(send()).rejects.toThrow("can't be reached");
    expect(waits.length).toBeLessThan(8);
  });

  it("gives up when pieces never get through but questions do", async () => {
    onPut((_, url, init) => (new Headers(init.headers).get("Content-Range")!.startsWith("bytes */") ? undefined : new Response("", { status: 500 })));
    await expect(send()).rejects.toThrow("can't be reached");
    expect(waits.length).toBeLessThan(8);
  });

  it("says when the storage is full, and when the upload is over", async () => {
    onPut(() => Response.json({ error: { errors: [{ reason: "storageQuotaExceeded" }] } }, { status: 403 }));
    await expect(send()).rejects.toThrow("storage is full");
    onPut(() => new Response("", { status: 404 }));
    await expect(send()).rejects.toMatchObject({ retry: true });
  });

  it("sends nothing to an address that is not Google's", async () => {
    google.deploy(`function doGet() {} function doPost() { return { text: JSON.stringify({ ok: true, version: ${SCRIPT_VERSION}, session: 'https://evil.example/upload/drive/v3/files' }) }; }`);
    await expect(send()).rejects.toThrow("did not answer the way");
    expect(google.requests.some(({ url }) => url.includes("evil"))).toBe(false);
  });
});

describe("fetching a file", () => {
  const bytes = Buffer.alloc(9 * 1024 * 1024 + 1, "words ");
  const left = () => readdir(join(dir, "transfers"));

  it("puts the pieces together and tries a broken one again", async () => {
    const { id } = google.add("Road.longhand", bytes);
    let count = 0;
    google.intercept = () => (++count === 3 ? html("busy", 503) : undefined);
    const file = await download(access, id, waiting);
    expect(file).toMatchObject({ name: "Road.longhand", extension: "longhand" });
    expect((await readFile(file.path)).equals(bytes)).toBe(true);
    expect(waits).toHaveLength(1);
  });

  it("names a Google document as the Word file it becomes", async () => {
    const { id } = google.add("My draft", Buffer.from("word"), { mimeType: "application/vnd.google-apps.document" });
    expect(await download(access, id, waiting)).toMatchObject({ name: "My draft.docx", extension: "docx" });
  });

  it("stops when the script sends empty pieces without end", async () => {
    let asked = 0;
    google.intercept = (url) => {
      if (url.host !== "script.googleusercontent.com") return undefined;
      if (++asked > 5) throw new Error("asked without end");
      const first = asked === 1;
      return Response.json({ ok: true, version: SCRIPT_VERSION, name: "a.txt", mimeType: "text/plain", data: first ? "eHh4eA==" : "", next: 4, size: 8, sha256: null });
    };
    await expect(download(access, "file_00000001", waiting)).rejects.toThrow("did not arrive in one piece");
    expect(asked).toBe(2);
    expect(await left()).toEqual([]);
  });

  it("keeps nothing when the file is damaged, changes halfway, or is of another kind", async () => {
    const whole = google.add("a.txt", Buffer.from("text"));
    google.intercept = (url) =>
      url.host === "script.googleusercontent.com"
        ? Response.json({ ok: true, version: SCRIPT_VERSION, name: "a.txt", mimeType: "text/plain", data: "eHh4eA==", next: null, size: 4, sha256: sha256(whole.bytes) })
        : undefined;
    await expect(download(access, whole.id, waiting)).rejects.toThrow("did not arrive in one piece");

    const large = google.add("b.longhand", bytes);
    let asked = 0;
    google.intercept = () => {
      if (++asked === 3) large.bytes = Buffer.alloc(bytes.length, "other ");
      return undefined;
    };
    await expect(download(access, large.id, waiting)).rejects.toThrow("changed in Google Drive");

    google.intercept = null;
    await expect(download(access, google.add("photo.jpg", Buffer.from("x")).id, waiting)).rejects.toThrow("can't open that kind");
    expect(await left()).toEqual([]);
  });
});

it("lists every page", async () => {
  const page = (files: object[], nextPageToken?: string) => Response.json({ ok: true, version: SCRIPT_VERSION, files, nextPageToken });
  const file = { id: "file_00000001", name: "a", mimeType: "text/plain", modifiedTime: "2026-12-20T14:05:00.000Z" };
  let count = 0;
  google.intercept = () => (++count === 1 ? page([file], "more") : page([file]));
  expect(await listFolder(access)).toHaveLength(2);
  count = -1000;
  google.intercept = () => (count++, page([file], "more"));
  expect(await listFolder(access, 3)).toHaveLength(3);
});

it("locks the password for one account", () => {
  const secret = newSecret();
  const locked = lockSecret(secret, "writer");
  expect(locked).not.toContain(secret);
  expect(unlockSecret(locked, "writer")).toBe(secret);
  expect(unlockSecret(locked, "someone else")).toBeNull();
  expect(unlockSecret("damaged", "writer")).toBeNull();
  expect(unlockSecret(`${locked.slice(0, -6)}AAAA==`, "writer")).toBeNull();
});
