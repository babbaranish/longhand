import { auth, isAllowedAuthRequest } from "@/server/auth";
import { errorResponse, noStore } from "@/server/http";

async function handle(request: Request): Promise<Response> {
  if (!isAllowedAuthRequest(request)) return errorResponse("not_found", "There is nothing here.");
  let response: Response;
  try {
    response = await auth().handler(request);
  } catch (error) {
    // Only the name: the message of a database error holds tokens and password hashes.
    console.error("auth", (error as Error)?.name ?? "Error");
    return errorResponse("server", "Something went wrong on the server. Try again.");
  }
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", noStore["Cache-Control"]);
  const { pathname } = new URL(request.url);
  // Only the cache: the browser's storage may hold text that has not reached the server yet.
  if (response.ok && pathname.endsWith("/sign-out")) headers.set("Clear-Site-Data", '"cache"');
  // These answers include the session token, which belongs only in the HttpOnly cookie.
  if (response.ok && /\/passkey\/verify-\w+$/.test(pathname)) {
    headers.delete("Content-Length");
    return Response.json({ ok: true }, { headers });
  }
  return new Response(response.body, { status: response.status, headers });
}

export { handle as GET, handle as POST };
