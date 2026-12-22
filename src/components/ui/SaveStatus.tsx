"use client";

import { Check, CircleDashed, CloudOff, LoaderCircle, TriangleAlert } from "lucide-react";
import { useSyncExternalStore } from "react";
import type { SaveInfo } from "@/lib/save-info";
import { Button } from "./Button";
import { cx } from "./cx";

const WIDEST = "Saved automatically";

const icon = { "aria-hidden": true, size: 14, strokeWidth: 1.75, className: "shrink-0" } as const;

function words({ phase, manual }: SaveInfo): string {
  if (phase === "unsaved") return "Unsaved changes";
  if (phase === "saving") return "Saving…";
  if (phase === "saved") return manual ? "Saved manually" : WIDEST;
  return phase === "failed" ? "Save failed" : "";
}

function Icon({ phase, warning }: SaveInfo) {
  if (phase === "failed" || warning) return <TriangleAlert {...icon} />;
  if (phase === "unsaved") return <CircleDashed {...icon} />;
  if (phase === "saving") return <LoaderCircle {...icon} className="shrink-0 motion-safe:animate-spin" />;
  return phase === "saved" ? <Check {...icon} /> : null;
}

/** A draft that can't be sent now but is stored here says so, see lib/manuscript/session.ts. Any other failure is a real one. */
export const isKept = ({ phase, error }: SaveInfo) => phase === "failed" && !!error?.includes("Your words are kept in this browser");

/**
 * Says how far the latest change has come. The words keep their room, so nothing beside them moves. `kept`: it has not
 * reached the server, but only because that is out of reach, and this browser has it. Nothing is wrong with that.
 */
export function SaveStatus({ info, kept = false, className }: { info: SaveInfo; kept?: boolean; className?: string }) {
  const { phase, savedAt, manual, error, warning, onRetry } = info;
  const failed = phase === "failed";
  const reason = failed ? error : warning;
  const says = kept ? "Offline, kept in this browser" : words(info);
  // Ordinary saving is silent: it happens every few seconds.
  const spoken = failed ? `${says}. ${error ?? ""}`.trim() : phase === "saved" && manual ? says : "";
  return (
    <div className={cx("flex min-h-7 min-w-0 items-center gap-1.5 text-xs", failed && !kept ? "text-danger" : "text-ink-soft", className)}>
      <span className="flex w-3.5 shrink-0">{kept ? <CloudOff {...icon} /> : <Icon {...info} />}</span>
      <span className="grid shrink-0 whitespace-nowrap *:col-start-1 *:row-start-1">
        {!failed && <span aria-hidden="true" className="invisible">{WIDEST}</span>}
        <span>{says}</span>
      </span>
      {failed && onRetry && (
        // On touch the target is larger than the button looks, so that it does not push the line apart.
        <Button
          variant="quiet" size="sm" onClick={onRetry}
          className="relative h-7! pointer-coarse:after:absolute pointer-coarse:after:-inset-2"
        >
          Retry
        </Button>
      )}
      {reason ? (
        <span data-reason title={reason} className="min-w-0 truncate">{reason}</span>
      ) : (
        !failed && <span className="min-w-0 truncate tabular-nums sm:min-w-[10ch]">{phase === "saved" && savedAt && <SavedAt at={savedAt} />}</span>
      )}
      <span role="status" className="sr-only">{spoken}</span>
    </div>
  );
}

const TICK = 10_000;
const everyTick = (onChange: () => void) => {
  const timer = setInterval(onChange, TICK);
  return () => clearInterval(timer);
};

/** Redraws itself as time passes, and nothing around it. */
function SavedAt({ at }: { at: string }) {
  // The server's clock and time zone are not the writer's, so there is nothing to show until the page is live.
  const now = useSyncExternalStore(everyTick, () => Math.floor(Date.now() / TICK) * TICK, () => null);
  if (now === null) return null;
  const full = new Date(at).toLocaleString("en-GB", { dateStyle: "long", timeStyle: "short" });
  return (
    <time dateTime={at} title={full}>
      <span aria-hidden="true">{ago(at, now)}</span>
      <span className="sr-only">{full}</span>
    </time>
  );
}

export function ago(at: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(at)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} hr ago`;
  return new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}
