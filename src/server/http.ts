import type { z } from "zod";
import { plainMessage } from "@/lib/plain-message";
import type { ApiErrorBody, ApiErrorCode } from "@/lib/types";
import { env } from "./env";
import { AppError } from "./errors";
import { getUserId } from "./session";

const STATUS: Record<ApiErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  invalid: 400,
  too_large: 413,
  rate_limited: 429,
  conflict: 409,
  server: 500,
};

export const noStore = { "Cache-Control": "private, no-store" };

export function errorResponse(code: ApiErrorCode, message: string) {
  const body: ApiErrorBody = { error: { code, message } };
  return Response.json(body, { status: STATUS[code], headers: noStore });
}

type RouteContext<P> = { params: Promise<P> };

/**
 * Every API route goes through this: it requires a session, rejects cross-site writes,
 * and turns errors into safe messages. Handlers return plain data or a Response.
 */
export function withUser<P = Record<string, never>>(
  handler: (args: { userId: string; request: Request; params: P }) => Promise<unknown>,
) {
  return async (request: Request, context: RouteContext<P>): Promise<Response> => {
    try {
      if (request.method !== "GET" && request.method !== "HEAD") {
        // Browsers always send Origin on writes, so a missing one is refused too.
        if (request.headers.get("origin") !== new URL(env().APP_ORIGIN).origin) {
          return errorResponse("forbidden", "This request did not come from Longhand.");
        }
      }
      const userId = await getUserId();
      if (!userId) return errorResponse("unauthorized", "Sign in to continue.");
      const result = await handler({ userId, request, params: await context.params });
      if (result instanceof Response) return result;
      return Response.json(result ?? { ok: true }, { headers: noStore });
    } catch (error) {
      if (error instanceof AppError) return errorResponse(error.code, error.message);
      // Name and code only: messages and stacks can carry manuscript text or SQL parameters.
      const e = error as { name?: string; code?: string };
      console.error("api error", new URL(request.url).pathname, e?.name, e?.code);
      return errorResponse("server", "Something went wrong on the server. What you wrote in a chapter is still in this browser.");
    }
  };
}

/** `getTimezoneOffset` of the writer's browser, or undefined when it was not sent or makes no sense. */
export function utcOffset(request: Request): number | undefined {
  const sent = request.headers.get("x-utc-offset");
  return sent && /^-?\d{1,3}$/.test(sent) ? Number(sent) : undefined;
}

/** Reads a JSON body with a hard byte limit, then validates it. */
export async function readJson<T extends z.ZodType>(
  request: Request,
  schema: T,
  maxBytes = 256 * 1024,
): Promise<z.output<T>> {
  const bytes = await readBytes(request, maxBytes);
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new AppError("invalid", "The request could not be read.");
  }
  return parse(schema, json);
}

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const [issue] = parsed.error.issues;
  throw new AppError("invalid", issue.path.length > 0 ? plainMessage(issue) : "The request could not be read.");
}

export async function readBytes(request: Request, maxBytes: number): Promise<Uint8Array> {
  const tooLarge = () => new AppError("too_large", `That is larger than the ${Math.round(maxBytes / 1024 / 1024) || 1} MB limit.`);
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) throw tooLarge();
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}
