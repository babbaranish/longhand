"use client";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { api } from "@/lib/api";
import { createDraftQueue, fieldPatch, type QueueStatus } from "./draft-queue";
import { browserStorage, keepCopies, planRestore, readCopies, valuesIn } from "./draft-copies";
import { IDLE_SAVE, nextSaveState, type SaveState } from "@/components/settings/save-state";
import { projectUpdate } from "@/lib/validation";
import type { FrontMatter, Project } from "@/lib/types";
import type { z } from "zod";

export type FieldName =
  | "title"
  | "subtitle"
  | "description"
  | "synopsis"
  | "genre"
  | "type"
  | "status"
  | "cloth"
  | "targetWords"
  | "coverAssetId"
  | `frontMatter.${keyof FrontMatter}`;

/**
 * Local draft of a book's details. Edits are saved by a queue (see draft-queue.ts). The server's reply never
 * overwrites what the writer has typed since. Pending text is sent when the page is hidden, left or closed.
 */
export function useProjectDraft(project: Project) {
  const [draft, setDraft] = useState(project);
  const draftRef = useRef(project);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [status, setStatus] = useState<QueueStatus>({ kind: "saved", failing: false });
  const [save, setSave] = useState<SaveState>(IDLE_SAVE);
  // Unsent text from an earlier visit whose field has since changed on the server. The writer decides.
  const [conflicts, setConflicts] = useState<Record<string, unknown>>({});
  // The server values this page has confirmed, and the browser store for unsent text.
  const [tracker] = useState(() => ({ acked: new Map<string, unknown>(), storage: browserStorage() }));
  const [keep] = useState(() =>
    keepCopies(tracker.storage, project.id, (name) => serverValueOf(project, tracker.acked, name)),
  );
  const [queue] = useState(() =>
    createDraftQueue({
      keep,
      send: async (patch, { keepalive }) => {
        await api(`/api/projects/${project.id}`, { method: "PATCH", body: patch, keepalive });
        for (const [name, value] of valuesIn(patch)) tracker.acked.set(name, value);
      },
      onStatus: (next) => {
        setStatus(next);
        setSave((prev) => nextSaveState(prev, next.kind, next.message));
      },
    }),
  );

  // Unsent text kept in this browser is checked against the server. Matching text is dropped, text based on the
  // current server value is sent again, and anything else waits for the writer to choose.
  useEffect(() => {
    const plan = planRestore(readCopies(tracker.storage, project.id), (name) =>
      serverValueOf(project, tracker.acked, name),
    );
    for (const name of plan.drop) keep.clear(name);
    const sends = plan.send.filter(({ name, value }) => projectUpdate.safeParse(fieldPatch(name, value)).success);
    let next = draftRef.current;
    for (const { name, value } of sends) next = applyEdit(next, name as FieldName, value);
    draftRef.current = next;
    setDraft(next);
    for (const { name, value } of sends) queue.change(name, fieldPatch(name, value), true);
    setConflicts(Object.fromEntries(plan.conflict.map(({ name, value }) => [name, value])));
  }, [project, tracker, keep, queue]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") queue.flush();
    };
    window.addEventListener("pagehide", queue.flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", queue.flush);
      document.removeEventListener("visibilitychange", onVisibility);
      // Client navigation unmounts the page. Sending now keeps the text, and retries carry on in the queue.
      queue.flush();
    };
  }, [queue]);

  useEffect(() => {
    if (!status.failing) return;
    // Only while a save is failing: the writer would otherwise lose text with no warning.
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [status.failing]);

  function change(name: FieldName, value: unknown, now = false) {
    const next = applyEdit(draftRef.current, name, value);
    draftRef.current = next;
    setDraft(next);
    setErrors((prev) => ({ ...prev, [name]: problemFor(name, value) ?? undefined }));
    const body = fieldPatch(name, value);
    queue.change(name, projectUpdate.safeParse(body).success ? body : null, now);
  }

  /** Saves a text field now, for example when it loses focus. */
  function commit(name: FieldName) {
    queue.commit(name);
  }

  /** Keeps the unsent text in the field, or discards it. Either way the copy is removed. */
  function resolveConflict(name: string, useText: boolean) {
    const value = conflicts[name];
    setConflicts(Object.fromEntries(Object.entries(conflicts).filter(([key]) => key !== name)));
    if (useText) change(name as FieldName, value, true);
    else keep.clear(name);
  }

  return { draft, errors, status, save, conflicts, resolveConflict, change, commit };
}

export type DraftForm = ReturnType<typeof useProjectDraft>;

/** Props for a text input or textarea bound to one field. */
export function textBinding(form: DraftForm, name: FieldName) {
  return {
    value: textValue(form.draft, name),
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => form.change(name, event.target.value),
    onBlur: () => form.commit(name),
  };
}

function textValue(draft: Project, name: FieldName): string {
  const [head, sub] = name.split(".");
  const value =
    head === "frontMatter" ? draft.frontMatter[sub as keyof FrontMatter] : draft[head as keyof Project];
  return typeof value === "string" ? value : "";
}

/** The server value of a field: the last one this page saw confirmed, else the one it loaded with. */
function serverValueOf(project: Project, acked: Map<string, unknown>, name: string): unknown {
  if (acked.has(name)) return acked.get(name);
  const [head, sub] = name.split(".");
  return head === "frontMatter" ? project.frontMatter[sub as keyof FrontMatter] : project[head as keyof Project];
}

function applyEdit(draft: Project, name: FieldName, value: unknown): Project {
  const [head, sub] = name.split(".");
  if (head === "frontMatter") return { ...draft, frontMatter: { ...draft.frontMatter, [sub]: value } };
  return { ...draft, [head]: value };
}

function problemFor(name: FieldName, value: unknown): string | null {
  const result = projectUpdate.safeParse(fieldPatch(name, value));
  if (result.success) return null;
  const issue = result.error.issues.find((item) => item.path.join(".") === name);
  return issue ? plainMessage(issue) : null;
}

type Issue = z.ZodError["issues"][number];

function plainMessage(issue: Issue): string {
  if (issue.code === "too_big") {
    return issue.origin === "string"
      ? `Use ${issue.maximum} characters or fewer.`
      : `Use ${issue.maximum} or less.`;
  }
  if (issue.code === "too_small") {
    return issue.origin === "string" ? "Needs at least one character." : `Use ${issue.minimum} or more.`;
  }
  if (issue.code === "invalid_type") return "Use a whole number.";
  return issue.message;
}
