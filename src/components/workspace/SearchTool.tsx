"use client";

import { useEffect, useRef, type ComponentProps } from "react";
import { SearchPanel } from "@/components/panels/SearchPanel";

/** Puts the cursor in the Find field each time `find` goes up. It sits next to the panel because the panel loads late. */
export function SearchTool({ find, ...props }: ComponentProps<typeof SearchPanel> & { find: number }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!find) return;
    const field = panel.current?.querySelector<HTMLInputElement>('input[type="search"]');
    field?.focus();
    field?.select();
  }, [find]);
  return <div ref={panel}><SearchPanel {...props} /></div>;
}
