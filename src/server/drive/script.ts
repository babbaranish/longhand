/** Raise this with every change to the script below. Longhand then asks for the new script to be copied. */
export const SCRIPT_VERSION = 2;

// No backticks and no dollar-brace in here: the text sits in a template. It runs in the writer's own Google account.
const SOURCE = String.raw`// Longhand's helper for Google Drive, version VERSION_HERE.
// It adds files to one folder, and lists and reads the files in that folder. It cannot change or delete a file.
// Keep it private: it holds the password between Longhand and this script.
const FOLDER = "FOLDER_HERE";
const SECRET = "SECRET_HERE";

const API = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FIELDS = "id,name,mimeType,size,sha256Checksum,modifiedTime";
const GOOGLE_DOC = "application/vnd.google-apps.document";
const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PIECE = 4 * 1024 * 1024;
const ACTIONS = new Map([["check", check], ["list", list], ["start", start], ["read", read]]);

function doGet() {
  return reply({ ok: true, app: "longhand", version: VERSION_HERE });
}

function doPost(e) {
  try {
    const request = JSON.parse(e.postData.contents);
    if (hash(request.secret) !== hash(SECRET)) throw failure("secret");
    const action = ACTIONS.get(request.action);
    if (!action) throw failure("action");
    return reply({ ...action(request), ok: true, version: VERSION_HERE });
  } catch (error) {
    const reason = error.reason || (/too many times/i.test(error.message) ? "quota" : "failed");
    return reply({ ok: false, error: reason, status: error.status || null, version: VERSION_HERE });
  }
}

// Run this one by hand to allow the access Google asks for, and allow all of it.
function allowAccess() {
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
}

// Never called, and it must stay. Google reads this code to decide which access to ask for. Without a line that makes a
// file it asks for read-only access, and then every backup is refused.
function needsToWrite() {
  DriveApp.createFile("Longhand", "");
}

// Also opens an upload, to be sure that saving works. Nothing is sent to it, so no file is made.
function check() {
  const folder = json(API + "/" + FOLDER + "?supportsAllDrives=true&fields=" + encodeURIComponent("name,trashed,capabilities/canAddChildren"));
  if (folder.trashed) throw failure("folder");
  if (folder.capabilities && folder.capabilities.canAddChildren === false) throw failure("readonly");
  const upload = start({ name: "Longhand check", mimeType: "text/plain", size: 1 });
  let sharing = "UNKNOWN";
  try {
    sharing = String(DriveApp.getFolderById(FOLDER).getSharingAccess());
  } catch (error) {
    // Some shared drives do not tell.
  }
  let account = "";
  try {
    account = Session.getEffectiveUser().getEmail() || "";
  } catch (error) {
    // Some work accounts do not tell.
  }
  return { folder: folder.name, sharing: sharing, account: account, session: upload.session };
}

function list(request) {
  const query = "'" + FOLDER + "' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'";
  return json(API + "?pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true" +
    "&orderBy=" + encodeURIComponent("modifiedTime desc") +
    "&fields=" + encodeURIComponent("nextPageToken,files(" + FIELDS + ")") +
    "&q=" + encodeURIComponent(query) +
    (request.page ? "&pageToken=" + encodeURIComponent(request.page) : ""));
}

// Opens an upload for one new file. The bytes then go straight from Longhand to Google.
function start(request) {
  const response = call(UPLOAD + "?uploadType=resumable&supportsAllDrives=true&fields=" + encodeURIComponent(FIELDS), {
    method: "post",
    contentType: "application/json; charset=UTF-8",
    headers: { "X-Upload-Content-Type": request.mimeType, "X-Upload-Content-Length": String(request.size) },
    payload: JSON.stringify({ name: String(request.name).slice(0, 200), mimeType: request.mimeType, parents: [FOLDER] }),
  });
  const headers = response.getHeaders();
  return { session: headers.Location || headers.location };
}

function read(request) {
  if (!/^[\w-]{10,200}$/.test(request.id)) throw failure("not_found");
  const file = json(API + "/" + request.id + "?supportsAllDrives=true&fields=" + encodeURIComponent(FIELDS + ",parents,trashed"));
  if (file.trashed || !(file.parents || []).includes(FOLDER)) throw failure("not_found");
  const about = { name: file.name, mimeType: file.mimeType };
  if (file.mimeType === GOOGLE_DOC) {
    const word = call(API + "/" + request.id + "/export?mimeType=" + encodeURIComponent(WORD), {}).getContent();
    return { ...about, data: Utilities.base64Encode(word), next: null, size: word.length, sha256: null };
  }
  const size = Number(file.size || 0);
  const from = Number(request.from || 0);
  if (!Number.isInteger(from) || from < 0 || from > size) throw failure("failed");
  const end = Math.min(from + PIECE, size);
  const data = from === end ? "" : Utilities.base64Encode(call(API + "/" + request.id + "?alt=media&supportsAllDrives=true", {
    headers: { Range: "bytes=" + from + "-" + (end - 1) },
  }).getContent());
  return {
    ...about,
    data: data,
    next: end < size ? end : null,
    size: size,
    sha256: file.sha256Checksum || null,
  };
}

function call(url, options) {
  const headers = { Authorization: "Bearer " + ScriptApp.getOAuthToken(), ...options.headers };
  const response = UrlFetchApp.fetch(url, { ...options, headers: headers, muteHttpExceptions: true });
  const status = response.getResponseCode();
  if (status >= 300) throw failure(why(url, status, response.getContentText()), status);
  return response;
}

// Google's own words for what went wrong. They are the same in every language.
function why(url, status, text) {
  if (/accessNotConfigured|SERVICE_DISABLED/.test(text)) return "service";
  if (/insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT|appNotAuthorizedToFile/.test(text) || status === 401) return "scope";
  if (/storageQuotaExceeded/.test(text)) return "full";
  if (/dailyLimitExceeded|quotaExceeded/.test(text)) return "quota";
  if (/rateLimitExceeded/i.test(text) || status === 429 || status >= 500) return "busy";
  if (/insufficientFilePermissions|insufficientParentPermissions|cannotAddParent/.test(text)) return "readonly";
  if (status === 404) return url.startsWith(UPLOAD) || url.includes(FOLDER) ? "folder" : "not_found";
  return "drive";
}

function json(url) {
  return JSON.parse(call(url, {}).getContentText());
}

function failure(reason, status) {
  return Object.assign(new Error(reason), { reason: reason, status: status });
}

function hash(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text)).join();
}

function reply(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
`;

/** The text the writer pastes into script.google.com. Both values end up inside code, so nothing else may pass. */
export function buildScript(folderId: string, secret: string): string {
  if (!/^[\w-]+$/.test(folderId) || !/^[\w-]+$/.test(secret)) throw new Error("not safe to put in the script");
  return SOURCE.replaceAll("VERSION_HERE", String(SCRIPT_VERSION)).replace("FOLDER_HERE", folderId).replace("SECRET_HERE", secret);
}
