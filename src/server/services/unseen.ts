import { AppError } from "../errors";

/**
 * Text the writer has not seen is never replaced: `was` is what the new text was based on. The new text may be stored
 * already, when only the answer to it got lost. Call it under a lock.
 */
export function refuseUnseen(stored: object, next: object, was: object = {}) {
  const textOf = (from: object, field: string) => (from as Record<string, string | undefined>)[field];
  for (const [field, seen] of Object.entries(was)) {
    const now = textOf(stored, field) ?? "";
    const wanted = textOf(next, field);
    if (wanted !== undefined && now !== seen && now !== wanted) {
      throw new AppError("conflict", "This text was changed in another window or on another device.");
    }
  }
}
