import { AppError } from "../errors";

const ID = /^[\w-]{10,200}$/;
const MAX = 2_000;

function readUrl(text: string): URL | null {
  if (text.length > MAX) return null;
  try {
    return new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
}

/** The folder's id from the link the writer pasted, or the id on its own. It is later written into the script. */
export function folderIdFrom(pasted: string): string {
  const text = pasted.trim();
  if (ID.test(text)) return text;
  const url = readUrl(text);
  if (url?.hostname === "drive.google.com") {
    const id =
      /^\/drive\/(?:u\/\d+\/|mobile\/)*folders\/([\w-]+)\/?$/.exec(url.pathname)?.[1] ??
      (/^\/(?:open|folderview)$/.test(url.pathname) ? url.searchParams.get("id") : null);
    if (id && ID.test(id)) return id;
  }
  throw new AppError(
    "invalid",
    "That is not a link to a Google Drive folder. Open the folder in Google Drive and copy the address, which has /folders/ in it.",
  );
}

/**
 * The script's address, built again from the parts that were recognised. Longhand's server calls this address, so
 * what was pasted is never used as it is: otherwise it could be pointed at something inside the home network.
 */
export function scriptUrlFrom(pasted: string): string {
  const url = readUrl(pasted.trim());
  if (url?.hostname === "script.google.com") {
    if (/\/dev\/?$/.test(url.pathname)) {
      throw new AppError("invalid", "That is the test address, which ends in /dev. Copy the Web app URL, which ends in /exec.");
    }
    const personal = /^\/macros\/(?:u\/\d+\/)?s\/([\w-]+)\/exec\/?$/.exec(url.pathname);
    if (personal && ID.test(personal[1])) return `https://script.google.com/macros/s/${personal[1]}/exec`;
    const work = /^\/a\/macros\/((?:[a-z0-9-]+\.)+[a-z0-9-]+)\/s\/([\w-]+)\/exec\/?$/i.exec(url.pathname);
    if (work && ID.test(work[2])) return `https://script.google.com/a/macros/${work[1].toLowerCase()}/s/${work[2]}/exec`;
  }
  throw new AppError("invalid", "That is not the Web app URL of a script. It starts with https://script.google.com/ and ends in /exec.");
}

/** Where a script's answer may be fetched from. Null for anywhere else. */
export function answerUrl(location: string | null): URL | null {
  return exactly(location, "script.googleusercontent.com");
}

/** Where a file may be sent. Null for anywhere else. */
export function uploadUrl(session: string | null): URL | null {
  const url = exactly(session, "www.googleapis.com");
  return url?.pathname === "/upload/drive/v3/files" ? url : null;
}

function exactly(text: string | null, host: string): URL | null {
  if (!text || !URL.canParse(text)) return null;
  const url = new URL(text);
  // host holds the port as well, so any port but the normal one is refused.
  return url.protocol === "https:" && url.host === host && !url.username && !url.password ? url : null;
}
