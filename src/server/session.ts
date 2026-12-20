import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "./auth";

/** The signed-in user's id, or null. */
export async function getUserId(): Promise<string | null> {
  const session = await auth().api.getSession({ headers: await headers() });
  return session?.user.id ?? null;
}

/** For pages. */
export async function requireUserId(): Promise<string> {
  return (await getUserId()) ?? redirect("/sign-in");
}
