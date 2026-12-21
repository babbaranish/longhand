import type { ApiErrorBody, ApiErrorCode } from "./types";

export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode | "offline",
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** The only way client code talks to the server. */
export async function api<T>(
  path: string,
  init: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown; signal?: AbortSignal; keepalive?: boolean } = {},
): Promise<T> {
  let response: Response;
  const isRaw = init.body instanceof Blob;
  try {
    response = await fetch(path, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      // The server may be in another time zone, and has to know what was made on the writer's own day.
      headers: init.body === undefined || isRaw
        ? undefined : { "Content-Type": "application/json", "X-Utc-Offset": String(new Date().getTimezoneOffset()) },
      body: init.body === undefined ? undefined : isRaw ? (init.body as Blob) : JSON.stringify(init.body),
      signal: init.signal,
      keepalive: init.keepalive,
      cache: "no-store",
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new ApiError("offline", "Longhand can't reach the server. Try again when it's back.");
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as ApiErrorBody | null;
    throw new ApiError(body?.error?.code ?? "server", body?.error?.message ?? "Something went wrong. Try again.");
  }
  return (await response.json()) as T;
}
