"use client";

import { useEffect } from "react";
import type { TreeQueue } from "@/components/workspace/tree-queue";
import { textOf } from "./text";

const RETRY_MS = 10_000;

/** For the open book: sends summaries and notes that a closed tab left in this browser, without the outline itself. */
export function useWaitingOutlineText(projectId: string, queue: TreeQueue) {
  useEffect(() => sendWaitingText(projectId, queue), [projectId, queue]);
}

/** Tries until the server answers. Returns the way to stop. */
export function sendWaitingText(projectId: string, queue: TreeQueue): () => void {
  const text = textOf(queue, projectId);
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const send = () => void text.sendWaiting().catch(() => {
    if (!stopped) timer = setTimeout(send, RETRY_MS);
  });
  send();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
