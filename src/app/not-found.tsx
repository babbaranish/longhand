import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main className="mx-auto grid min-h-dvh max-w-[60ch] content-center justify-items-start gap-4 px-5">
      <h1 className="font-serif text-3xl leading-tight">There is nothing at this address</h1>
      <p className="text-pretty text-ink-soft">
        The link may be old, or the book may have been deleted. Deleted books can be brought back from the shelf.
      </p>
      <Link href="/" className="inline-flex h-11 items-center rounded-sm bg-green px-4 text-sm font-medium text-green-ink hover:bg-green/90">
        Go to the shelf
      </Link>
    </main>
  );
}
