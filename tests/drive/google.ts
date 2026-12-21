import { createHash } from "node:crypto";
import vm from "node:vm";
import { buildScript } from "@/server/drive/script";

export const FOLDER = "1AbCdEfGhIjKlMnOp";
export const OTHER_FOLDER = "AnotherFolder123";
/** What Google answers when a script's access is read-only. */
export const NO_SCOPE = {
  status: 403,
  text: JSON.stringify({
    error: {
      code: 403,
      message: "Request had insufficient authentication scopes.",
      errors: [{ message: "Insufficient Permission", domain: "global", reason: "insufficientPermissions" }],
      status: "PERMISSION_DENIED",
      details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }],
    },
  }),
};
/** An error of the Drive API with the reason that Google documents. */
export const refusal = (status: number, reason: string) => ({ status, text: JSON.stringify({ error: { code: status, errors: [{ reason }] } }) });
export const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbTestDeployment/exec";
export const OTHER_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbOtherDeployment/exec";
export const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const DOC = "application/vnd.google-apps.document";

interface Script {
  doPost(e: unknown): { text: string };
  doGet(): { text: string };
}

export interface FakeFile {
  id: string;
  name: string;
  mimeType: string;
  bytes: Buffer;
  parents: string[];
  trashed?: boolean;
}

/**
 * Google Drive and Apps Script in memory. The real script text runs against the same files that uploads land in, and
 * `fetch` is what Longhand's server sees. Set `next` to change how the next matching request is answered.
 */
export class FakeGoogle {
  files: FakeFile[] = [];
  sharing = "PRIVATE";
  account = "writer@example.test";
  folder: { name: string; trashed: boolean; capabilities: { canAddChildren: boolean } } | null = {
    name: "Novel backups", trashed: false, capabilities: { canAddChildren: true },
  };
  /** The Drive API's answer to every upload that the script opens. Null for the normal one. */
  refuseUploads: { status: number; text: string } | null = null;
  requests: { method: string; url: string; body: string }[] = [];
  uploads = new Map<string, { name: string; mimeType: string; parents: string[]; size: number; got: Buffer }>();
  /** Answers instead of the normal one. Return undefined to pass. */
  intercept: ((url: URL, init: RequestInit) => Promise<Response | undefined> | Response | undefined) | null = null;
  corrupt = false;
  /** Google gives a checksum only "if available". */
  hideChecksum = false;
  private answers = new Map<string, string>();
  private scripts = new Map<string, Script>();
  private count = 0;

  deploy(text: string, at = SCRIPT_URL) {
    // Google reads the code to decide on the access. Methods that only look at files get no more than read-only access.
    const context = this.services(/DriveApp\.create(File|Folder)\(/.test(text.replace(/^\s*\/\/.*$/gm, "")));
    vm.createContext(context);
    vm.runInContext(`${text}\nglobalThis.exported = { doPost, doGet };`, context);
    this.scripts.set(at, (context as unknown as { exported: Script }).exported);
  }

  deployWith(secret: string, folder = FOLDER) {
    this.deploy(buildScript(folder, secret));
  }

  add(name: string, bytes: Uint8Array, more: Partial<FakeFile> = {}): FakeFile {
    const file = { id: `file_${String(++this.count).padStart(8, "0")}`, name, mimeType: "application/zip", bytes: Buffer.from(bytes), parents: [FOLDER], ...more };
    this.files.push(file);
    return file;
  }

  /** What the script would answer, without the web around it. */
  post(question: object) {
    return JSON.parse(this.scripts.get(SCRIPT_URL)!.doPost({ postData: { contents: JSON.stringify(question) } }).text) as Record<string, unknown>;
  }

  fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input);
    this.requests.push({ method: init.method ?? "GET", url: url.href, body: typeof init.body === "string" ? init.body : "" });
    const other = await this.intercept?.(url, init);
    if (other) return other;
    const script = this.scripts.get(url.href);
    if (script) {
      const key = String(++this.count);
      this.answers.set(key, script.doPost({ postData: { contents: init.body } }).text);
      return new Response(null, { status: 302, headers: { Location: `https://script.googleusercontent.com/macros/echo?key=${key}` } });
    }
    if (url.host === "script.googleusercontent.com") {
      const key = url.searchParams.get("key")!;
      const text = this.answers.get(key);
      this.answers.delete(key); // one time only, as with Google
      return text === undefined ? html("gone") : new Response(text, { headers: { "Content-Type": "application/json" } });
    }
    if (url.host === "www.googleapis.com" && init.method === "PUT") return this.receive(url, init);
    throw new Error(`unexpected request to ${url.host}`);
  };

  private receive(url: URL, init: RequestInit): Response {
    const id = url.searchParams.get("upload_id")!;
    const upload = this.uploads.get(id);
    if (!upload) return new Response("", { status: 404 });
    const range = new Headers(init.headers).get("Content-Range")!;
    const sent = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
    if (sent) {
      if (Number(sent[1]) !== upload.got.length) return new Response("", { status: 400 });
      upload.got = Buffer.concat([upload.got, Buffer.from(init.body as Uint8Array)]);
    }
    if (upload.got.length < upload.size) {
      const headers: Record<string, string> = upload.got.length > 0 ? { Range: `bytes=0-${upload.got.length - 1}` } : {};
      return new Response(null, { status: 308, headers });
    }
    const bytes = this.corrupt ? Buffer.from("something else") : upload.got;
    const known = this.files.find((file) => file.id === `up_${id}_0000000`);
    const file = known ?? this.add(upload.name, bytes, { id: `up_${id}_0000000`, mimeType: upload.mimeType, parents: upload.parents });
    return Response.json(this.about(file));
  }

  private about(file: FakeFile): Record<string, unknown> {
    const { id, name, mimeType, bytes, parents, trashed = false } = file;
    const own = mimeType === DOC ? {} : { size: String(bytes.length), ...(!this.hideChecksum && { sha256Checksum: sha256(bytes) }) };
    return { id, name, mimeType, modifiedTime: "2026-12-20T14:05:00.000Z", parents, trashed, ...own };
  }

  /** The parts of Google's own services that the script uses. */
  private services(canWrite: boolean) {
    const answer = (status: number, body: Buffer | string, headers: Record<string, string> = {}) => ({
      getResponseCode: () => status,
      getContent: () => [...Buffer.from(body)],
      getContentText: () => String(body),
      getHeaders: () => headers,
    });
    return {
      DriveApp: { getFolderById: () => ({ getSharingAccess: () => this.sharing }) },
      ScriptApp: { getOAuthToken: () => "google-token" },
      Session: { getEffectiveUser: () => ({ getEmail: () => this.account }) },
      ContentService: {
        MimeType: { JSON: "json" },
        createTextOutput: (text: string) => ({ text, setMimeType: () => ({ text }) }),
      },
      Utilities: {
        DigestAlgorithm: { SHA_256: "sha256" },
        computeDigest: (_: string, text: string) => [...createHash("sha256").update(text).digest()],
        base64Encode: (bytes: number[]) => Buffer.from(bytes).toString("base64"),
      },
      UrlFetchApp: {
        fetch: (text: string, options: { headers: Record<string, string>; payload?: string }) => {
          const url = new URL(text);
          if (options.headers.Authorization !== "Bearer google-token") return answer(401, "{}");
          if (url.pathname.startsWith("/upload/")) {
            const refused = canWrite ? this.refuseUploads : NO_SCOPE;
            if (refused) return answer(refused.status, refused.text);
            const id = `session${++this.count}`;
            const { name, mimeType, parents } = JSON.parse(options.payload!) as { name: string; mimeType: string; parents: string[] };
            if (![FOLDER, OTHER_FOLDER].includes(parents.join())) return answer(404, "{}");
            this.uploads.set(id, { name, mimeType, parents, size: Number(options.headers["X-Upload-Content-Length"]), got: Buffer.alloc(0) });
            return answer(200, "", { Location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${id}` });
          }
          const [, , , , id, action] = url.pathname.split("/");
          if (!id) {
            const inside = this.files.filter((file) => !file.trashed && url.searchParams.get("q")!.includes(`'${file.parents[0]}' in parents`));
            return answer(200, JSON.stringify({ files: inside.map((file) => this.about(file)) }));
          }
          if (id === FOLDER || id === OTHER_FOLDER) return this.folder ? answer(200, JSON.stringify(this.folder)) : answer(404, "{}");
          const file = this.files.find((one) => one.id === id);
          if (!file) return answer(404, "{}");
          if (action === "export") return answer(200, file.bytes);
          if (url.searchParams.get("alt") !== "media") return answer(200, JSON.stringify(this.about(file)));
          const [from, to] = options.headers.Range.replace("bytes=", "").split("-").map(Number);
          return answer(206, file.bytes.subarray(from, to + 1));
        },
      },
    };
  }
}

export const html = (text: string, status = 200) =>
  new Response(`<!DOCTYPE html><title>Error</title>${text}`, { status, headers: { "Content-Type": "text/html" } });
