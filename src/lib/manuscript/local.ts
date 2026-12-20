import { sessions } from "./browser";
import type { OnlyCopy } from "./session";

export { OnlyCopyError, type OnlyCopy } from "./session";

/** True when this browser holds text that the server has not confirmed, or when that can't be ruled out. */
export function hasUnsavedLocalText(): Promise<boolean> {
  return sessions().hasUnsaved();
}

/**
 * For signing out, while still signed in. Deletes nothing and rejects with
 * - OnlyCopyError when `chapters` chapters exist only in this browser: the server does not have them at all,
 * - another Error, with a message to show, when some text could not be confirmed.
 *
 * To clear anyway, pass what `onlyLocalChapters` returned, once the writer has chosen to. A chapter that is not in
 * it, or whose text has changed since, is still kept and reported.
 */
export function clearLocalCopies(discard?: OnlyCopy[]): Promise<void> {
  return sessions().clearLocal(discard);
}

/** The chapters an OnlyCopyError is about, as plain text. Rejects when the server can't be asked. */
export function onlyLocalChapters(): Promise<OnlyCopy[]> {
  return sessions().onlyCopies();
}

/** For app start: sends text left behind by a crash or a closed window. Never rejects. */
export function syncLeftovers(): Promise<void> {
  return sessions().syncLeftovers();
}

/** For pages that show word counts: calls back when text has reached the server, so they can fetch them again. */
export function onTextSaved(listener: () => void): () => void {
  return sessions().onTextSaved(listener);
}
