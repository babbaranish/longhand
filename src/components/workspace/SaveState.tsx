"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { useDocument, type SaveState } from "@/lib/manuscript/use-document";
import { OFFLINE, PROBLEM, spoken } from "./state";

// Each part here listens to the open chapter by itself, so saving and counting redraw a few words and nothing else.

const WORDS: Record<SaveState, string> = {
  loading: "Opening", saved: "Saved", saving: "Saving", offline: OFFLINE, error: PROBLEM,
};

export function SaveWords({ nodeId, onlyTrouble = false }: { nodeId: string; onlyTrouble?: boolean }) {
  const { saveState } = useDocument(nodeId);
  if (onlyTrouble && saveState !== "offline" && saveState !== "error") return null;
  return (
    <p
      title={WORDS[saveState]} data-trouble={saveState === "offline" || saveState === "error" || undefined}
      className={`min-w-0 truncate text-sm ${saveState === "error" ? "text-danger" : "text-ink-soft"}`}
    >
      {saveState === "offline" ? (
        <>
          <span className="max-lg:hidden">{OFFLINE}</span>
          <span className="lg:hidden">Offline</span>
        </>
      ) : WORDS[saveState]}
    </p>
  );
}

/** What the top bar has no room for: why saving fails, and on a small screen what being offline means. */
export function SaveNotice({ nodeId }: { nodeId: string }) {
  const { doc, saveState, error, flush } = useDocument(nodeId);
  const [trying, setTrying] = useState(false);
  // Until there is a document the page itself says what is wrong.
  if (!doc) return null;
  if (saveState === "offline") return <p className="shrink-0 bg-rail px-4 py-2 text-sm text-ink-soft lg:hidden">{OFFLINE}</p>;
  if (saveState !== "error") return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 bg-danger-wash px-4 py-2 text-sm">
      <p className="min-w-0 flex-1 basis-60 text-pretty">{error}</p>
      <Button
        variant="quiet" size="sm" busy={trying} className="max-lg:h-11"
        onClick={() => {
          setTrying(true);
          flush().catch(() => {}).finally(() => setTrying(false));
        }}
      >
        Try again
      </Button>
    </div>
  );
}

/** Key by chapter. */
export function SaveSpeaker({ nodeId }: { nodeId: string }) {
  const { saveState, error } = useDocument(nodeId);
  const words = useRef<HTMLParagraphElement>(null);
  const trouble = useRef(false);
  useEffect(() => {
    const next = spoken(trouble.current, saveState, error);
    trouble.current = next.trouble;
    if (next.say && words.current) words.current.textContent = next.say;
  }, [saveState, error]);
  return <p ref={words} role="status" className="sr-only" />;
}

/** For a drawer, which covers the notice of the page and silences everything behind it. It stays in view when the drawer scrolls. */
export function DrawerNotice({ nodeId }: { nodeId: string }) {
  return (
    <div className="sticky top-0 z-10 [&>:not(.sr-only)]:mb-3">
      <SaveNotice nodeId={nodeId} />
      <SaveSpeaker nodeId={nodeId} />
    </div>
  );
}

const format = new Intl.NumberFormat("en");
export const counted = (n: number, noun = "word") => `${format.format(n)} ${n === 1 ? noun : `${noun}s`}`;

/** `stored` is the open chapter's count until its text has been counted, `elsewhere` that of all other chapters. */
export function WordCounts({ nodeId, stored, elsewhere }: { nodeId: string; stored: number; elsewhere: number }) {
  const here = useDocument(nodeId).wordCount ?? stored;
  return <>{`${counted(here)} here, ${format.format(elsewhere + here)} in the book`}</>;
}
