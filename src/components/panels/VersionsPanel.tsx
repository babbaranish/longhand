"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { VersionCompare } from "@/components/drafts/VersionCompare";
import { Button, Field, Input, useToast } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import type { VersionInfo, VersionKind } from "@/lib/types";
import { localDay } from "@/lib/words";

interface Props {
  /** the open draft */
  documentId: string | null;
  /** The draft's name, shown when the chapter has more than one. */
  draftName?: string | null;
  onBeforeRestore(): Promise<void>;
  onRestored(): Promise<void>;
  /** true while the editor must stay read-only (from before the save until the pull ends) */
  onRestoring?(busy: boolean): void;
}

interface Detail {
  id: string;
  info: VersionInfo;
  text: string;
}
interface ListState {
  run: number;
  items: VersionInfo[];
  failed: boolean;
}

const KIND_LABEL: Record<Exclude<VersionKind, "named">, string> = {
  auto: "Saved automatically",
  before_restore: "Before restoring an older version",
  before_replace: "Before replacing words",
};

export function VersionsPanel({ documentId, ...props }: Props) {
  if (!documentId) return <Note>Open a chapter to see its versions.</Note>;
  return <VersionsBody key={documentId} documentId={documentId} {...props} />;
}

// Keyed by draft in VersionsPanel, so switching drafts drops all state and late responses.
function VersionsBody({ documentId, draftName, onBeforeRestore, onRestored, onRestoring }: Props & { documentId: string }) {
  const toast = useToast();
  const [run, setRun] = useState(0);
  const [list, setList] = useState<ListState | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [restoring, setRestoring] = useState(false);
  const [comparing, setComparing] = useState(false);
  // Focus moves to the view's heading on open and back to the row that was opened on return.
  const viewHeading = useRef<HTMLHeadingElement>(null);
  const [returnId, setReturnId] = useState<string | null>(null);

  useEffect(() => {
    if (openId) viewHeading.current?.focus();
  }, [openId]);
  // The version is on the server but this screen has not caught up yet.
  const [pullPending, setPullPending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api<VersionInfo[]>(`/api/documents/${documentId}/versions`, { signal: controller.signal })
      .then((items) => setList({ run, items, failed: false }))
      .catch(() => {
        if (!controller.signal.aborted) setList({ run, items: [], failed: true });
      });
    return () => controller.abort();
  }, [documentId, run]);

  useEffect(() => {
    if (!openId) return;
    const controller = new AbortController();
    api<{ info: VersionInfo; text: string }>(`/api/versions/${openId}`, { signal: controller.signal })
      .then(({ info, text }) => setDetail({ id: openId, info, text }))
      .catch(() => {
        if (!controller.signal.aborted) setFailedId(openId);
      });
    return () => controller.abort();
  }, [openId, attempt]);

  const current = list?.run === run ? list : null;

  function open(id: string) {
    setFailedId(null);
    setOpenId(id);
  }

  function back() {
    setReturnId(openId);
    setOpenId(null);
  }

  async function restore(version: VersionInfo) {
    setRestoring(true);
    onRestoring?.(true);
    let serverRestored = false;
    try {
      await onBeforeRestore();
      await api(`/api/versions/${version.id}/restore`, { method: "POST", body: { day: localDay() } });
      serverRestored = true;
      await onRestored();
      setPullPending(false);
      setRun((n) => n + 1);
      toast(`Restored the version from ${clock(version.createdAt)}`);
    } catch (error) {
      if (serverRestored) {
        setPullPending(true);
        setRun((n) => n + 1);
      } else {
        toast(error instanceof ApiError ? error.message : "Restore failed. Try again.", { tone: "error" });
      }
    } finally {
      setRestoring(false);
      onRestoring?.(false);
      // The Restore button was disabled while busy, which dropped focus.
      viewHeading.current?.focus();
    }
  }

  // Retries only the pull: the version is already restored on the server.
  async function catchUp() {
    setRestoring(true);
    onRestoring?.(true);
    try {
      await onRestored();
      setPullPending(false);
      setRun((n) => n + 1);
    } catch {
      toast("Still can’t update the screen. Check the connection and try again.", { tone: "error" });
    } finally {
      setRestoring(false);
      onRestoring?.(false);
    }
  }

  const pullNotice = pullPending ? (
    <div className="flex flex-col items-start gap-2 border-b border-line pb-4">
      <p className="text-sm">The version is restored. Your screen will catch up when the connection is back.</p>
      <Button variant="quiet" size="sm" busy={restoring} onClick={catchUp}>
        Try again
      </Button>
    </div>
  ) : null;

  if (openId) {
    if (failedId === openId) {
      return (
        <div className="flex flex-col items-start gap-3">
          <h2 ref={viewHeading} tabIndex={-1} className="text-sm text-ink-soft focus:outline-none">
            Couldn’t open this version. Try again.
          </h2>
          <div className="flex gap-2">
            <Button variant="quiet" size="sm" onClick={() => { setFailedId(null); setAttempt((n) => n + 1); }}>
              Try again
            </Button>
            <Button variant="quiet" size="sm" onClick={back}>
              Back to list
            </Button>
          </div>
        </div>
      );
    }
    if (detail?.id !== openId)
      return (
        <h2 ref={viewHeading} tabIndex={-1} className="text-sm text-ink-soft focus:outline-none">
          Loading the version...
        </h2>
      );
    return (
      <div className="flex flex-col gap-5">
        {pullNotice}
        <div className="flex flex-col gap-3 border-b border-line pb-5">
          <div>
            <h2 ref={viewHeading} tabIndex={-1} className="font-serif text-base focus:outline-none">
              {describe(detail.info)}
            </h2>
            <p className="mt-1 text-sm text-ink-soft">{`${dayName(detail.info.createdAt)}, ${clock(detail.info.createdAt)}, ${words(detail.info.wordCount)}`}</p>
          </div>
          <p className="text-sm text-ink-soft">Your current text is saved first, so you can get it back from this list.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" busy={restoring} onClick={() => restore(detail.info)}>
              Restore this version
            </Button>
            <Button variant="outline" onClick={() => setComparing(true)}>
              Compare with now
            </Button>
            <Button variant="quiet" onClick={back}>
              Back to list
            </Button>
          </div>
        </div>
        {comparing && (
          <VersionCompare documentId={documentId} name={describe(detail.info)} text={detail.text} onClose={() => setComparing(false)} />
        )}
        <article className="flex flex-col gap-4 font-serif text-base leading-7 text-ink">
          {detail.text
            .split(/\n\s*\n/)
            .map((paragraph) => paragraph.trim())
            .filter(Boolean)
            .map((paragraph, index) => (
              <p key={index} className="whitespace-pre-wrap">
                {paragraph}
              </p>
            ))}
        </article>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {pullNotice}
      {draftName && <h3 className="font-serif text-base wrap-anywhere">{`Versions of “${draftName}”`}</h3>}
      <SaveForm
        documentId={documentId}
        beforeSave={onBeforeRestore}
        onSaved={() => setRun((n) => n + 1)}
      />
      {!current ? (
        <Note>Loading versions...</Note>
      ) : current.failed ? (
        <div className="flex flex-col items-start gap-2">
          <Note>Couldn’t load versions. Try again.</Note>
          <Button variant="quiet" size="sm" onClick={() => setRun((n) => n + 1)}>
            Try again
          </Button>
        </div>
      ) : current.items.length === 0 ? (
        <Note>Versions appear here as you write. You can also save one by name.</Note>
      ) : (
        <VersionList items={current.items} onOpen={open} focusId={returnId} />
      )}
    </div>
  );
}

function SaveForm({ documentId, beforeSave, onSaved }: { documentId: string; beforeSave(): Promise<void>; onSaved(): void }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    const trimmed = name.trim();
    setSaving(true);
    try {
      await beforeSave();
      await api(`/api/documents/${documentId}/versions`, { method: "POST", body: { name: trimmed } });
      setName("");
      onSaved();
      toast("Saved this version");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Couldn't save the version. Try again.", { tone: "error" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim() && !saving) void save();
      }}
    >
      <Field label="Name this version">
        <Input value={name} maxLength={200} onChange={(event) => setName(event.target.value)} />
      </Field>
      <div>
        <Button type="submit" variant="quiet" size="sm" busy={saving} disabled={!name.trim()}>
          Save this version
        </Button>
      </div>
    </form>
  );
}

function VersionList({ items, onOpen, focusId }: { items: VersionInfo[]; onOpen(id: string): void; focusId: string | null }) {
  // Returning from a version focuses the row that was opened.
  const rowRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusId) rowRef.current?.focus();
  }, [focusId]);

  // Rows keep the server's newest-first order, so each one compares with the next older version.
  const groups: { day: string; rows: { version: VersionInfo; diff: number | null }[] }[] = [];
  items.forEach((version, index) => {
    const older = items[index + 1];
    const day = localDay(new Date(version.createdAt));
    const row = { version, diff: older ? version.wordCount - older.wordCount : null };
    const group = groups.at(-1);
    if (group?.day === day) group.rows.push(row);
    else groups.push({ day, rows: [row] });
  });

  return (
    <div className="flex flex-col">
      {groups.map((group) => (
        <section key={group.day}>
          <h3 className="pb-1 pt-2 text-xs text-ink-soft">{dayName(group.rows[0].version.createdAt)}</h3>
          <ul>
            {group.rows.map(({ version, diff }) => (
              <li key={version.id} className="border-t border-line first:border-t-0">
                <button
                  ref={version.id === focusId ? rowRef : undefined}
                  type="button"
                  onClick={() => onOpen(version.id)}
                  className="flex w-full flex-col gap-1 py-3 text-left hover:text-ink"
                >
                  <span className="flex items-baseline justify-between gap-3 text-sm">
                    <span className={version.kind === "named" ? "font-serif" : undefined}>{describe(version)}</span>
                    <span className="shrink-0 tabular-nums text-ink-soft">{clock(version.createdAt)}</span>
                  </span>
                  <span className="text-xs tabular-nums text-ink-soft">
                    {!diff ? words(version.wordCount) : `${words(version.wordCount)}, ${signed(diff)}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-sm text-ink-soft">{children}</p>;
}

function describe(version: VersionInfo): string {
  if (version.kind === "named") return version.name ?? "Named version";
  return KIND_LABEL[version.kind];
}

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function clock(iso: string): string {
  const date = new Date(iso);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function dayName(iso: string): string {
  const day = localDay(new Date(iso));
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (day === localDay()) return "Today";
  if (day === localDay(yesterday)) return "Yesterday";
  return new Date(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

function words(count: number): string {
  return `${count.toLocaleString()} ${count === 1 ? "word" : "words"}`;
}

function signed(diff: number): string {
  return diff > 0 ? `+${diff.toLocaleString()}` : diff.toLocaleString();
}
