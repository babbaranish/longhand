"use client";

import { usePathname } from "next/navigation";
import { Opening } from "@/components/workspace/Opening";

export default function Loading() {
  // This also stands in for the book's details, which look nothing like a desk.
  const details = usePathname().endsWith("/details");
  return details ? <p role="status" className="p-5 text-ink-soft md:p-7">Loading</p> : <Opening />;
}
