"use client";

import { Button } from "@/components/ui";

// The error itself is never shown or logged here: it can hold database details.
export default function AppError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto grid min-h-dvh max-w-[60ch] content-center justify-items-start gap-4 px-4">
      <h1 className="text-xl font-semibold">This page did not load</h1>
      <p role="alert" className="text-pretty text-ink-soft">
        Longhand could not read what it needs just now. Saved writing is not affected. If trying again does not help,
        restart Longhand.
      </p>
      <Button onClick={retry}>Try again</Button>
    </main>
  );
}
