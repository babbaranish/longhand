import type { ApiErrorCode } from "@/lib/types";

/** Thrown by services. The message is shown to the writer, so never put internals in it. */
export class AppError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const notFound = (what: string) => new AppError("not_found", `${what} could not be found.`);
