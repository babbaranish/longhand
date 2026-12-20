"use client";

import { usePathname } from "next/navigation";
import { PageFrame } from "@/components/settings/PageFrame";
import { Opening } from "@/components/workspace/Opening";

export default function Loading() {
  // This also stands in for the book's details, which look nothing like a desk.
  const path = usePathname();
  if (!path.endsWith("/details")) return <Opening />;
  return (
    <PageFrame backHref={path.replace(/\/details$/, "")} backLabel="Back to the book" title="Book details" sections={[]}>
      <p role="status" className="text-ink-soft">Loading</p>
    </PageFrame>
  );
}
