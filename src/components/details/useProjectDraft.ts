"use client";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { api } from "@/lib/api";
import { createDraftQueue, fieldPatch, KEEPALIVE_LIMIT, type QueueStatus } from "./draft-queue";
import { browserStorage, fieldOf, keepCopies, planRestore, readCopies, valuesIn } from "./draft-copies";
import { detailsSaved } from "./details-saved";
import { TextGuard } from "./text-guard";
import { IDLE, type SaveInfo } from "@/lib/save-info";
import { plainProblems } from "@/lib/plain-message";
import { projectUpdate } from "@/lib/validation";
import type { FrontMatter, Project } from "@/lib/types";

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

/** Long texts are never saved over one that the writer has not seen. In the short fields the last save wins. */
const GUARDED = new Set(["description", "synopsis", "frontMatter.copyright", "frontMatter.dedication", "frontMatter.acknowledgements"]);

/**
 * Local draft of a book's details. Edits are saved by a queue (see draft-queue.ts). The server's reply never
 * overwrites what the writer has typed since. Pending text is sent when the page is hidden, left or closed.
 */
export function useProjectDraft(project: Project) {
  const [draft, setDraft] = useState(project);
  const draftRef = useRef(project);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  // null until the first change.
  const [status, setStatus] = useState<QueueStatus | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  // Unsent text from an earlier visit whose field has since changed on the server. The writer decides, one at a time.
  const [aside, setAside] = useState<{ name: string; value: unknown }[]>([]);
  // Text from another window or device that the writer has to choose or refuse before the field is saved again.
  const [others, setOthers] = useState<Record<string, string>>({});
  const [guard] = useState(() => new TextGuard());
  // The server values this page has confirmed, and the browser store for unsent text.
  const [tracker] = useState(() => ({ acked: new Map<string, unknown>(), storage: browserStorage() }));
  const [keep] = useState(() =>
    keepCopies(tracker.storage, project.id, (name) => serverValueOf(project, tracker.acked, name)),
  );
  const [queue] = useState(() =>
    createDraftQueue({
      keep: { write: keep.write, clear: (name) => { if (guard.otherOf(name) === null) keep.clear(name); } },
      send: async (patch, { keepalive }) => {
        const path = `/api/projects/${project.id}`;
        const [[name, value]] = valuesIn(patch);
        const store = async (was?: string) => {
          const body = was === undefined ? patch : { ...patch, was: fieldPatch(name, was) };
          const fits = new TextEncoder().encode(JSON.stringify(body)).length < KEEPALIVE_LIMIT;
          const saved = await api<Project>(path, { method: "PATCH", body, keepalive: keepalive && fits });
          // As the server stored it, which is without spaces at the ends.
          const stored = valueOf(saved, name) ?? null;
          tracker.acked.set(name, stored);
          setSavedAt(saved.updatedAt);
          detailsSaved(saved);
          return String(stored ?? "");
        };
        if (!GUARDED.has(name)) return void (await store());
        if (guard.baseOf(name) === undefined) guard.begin(name, String(serverValueOf(project, tracker.acked, name) ?? ""));
        await guard.save(name, String(value).trim(), (was) => store(was()), async () => String(valueOf(await api<Project>(path), name) ?? ""));
        const other = guard.otherOf(name);
        if (other !== null) setOthers((prev) => ({ ...prev, [name]: other }));
      },
      onStatus: setStatus,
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
    for (const { name, value } of sends) {
      guard.begin(name, String(serverValueOf(project, tracker.acked, name) ?? ""));
      queue.change(name, fieldPatch(name, value), true);
    }
    setAside(plan.conflict.map(({ name, value }) => ({ name: keep.setAside(name), value })));
  }, [project, tracker, keep, queue, guard]);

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

  const failing = status?.failing ?? false;
  useEffect(() => {
    if (!failing) return;
    // Only while a save is failing: the writer would otherwise lose text with no warning.
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [failing]);

  function change(name: FieldName, value: unknown, now = false) {
    const next = applyEdit(draftRef.current, name, value);
    draftRef.current = next;
    setDraft(next);
    // A message goes as soon as its problem does. A new one waits until the field is left.
    setErrors((prev) => (prev[name] ? { ...prev, [name]: problemFor(name, value) ?? undefined } : prev));
    const body = fieldPatch(name, value);
    queue.change(name, projectUpdate.safeParse(body).success ? body : null, now);
  }

  /** For when a text field loses focus: saves it now, or says what is wrong with it. */
  function commit(name: FieldName) {
    const problem = problemFor(name, valueOf(draftRef.current, name));
    setErrors((prev) => (prev[name] || problem ? { ...prev, [name]: problem ?? undefined } : prev));
    queue.commit(name);
  }

  /** Puts the text in the box into the field, or leaves the field as it is. Either way the box goes and the field is saved. */
  function resolveConflict(name: string, useText: boolean) {
    if (Object.hasOwn(others, name)) {
      guard.decide(name);
      setOthers(Object.fromEntries(Object.entries(others).filter(([key]) => key !== name)));
      change(name as FieldName, useText ? others[name] : valueOf(draftRef.current, name), true);
      return;
    }
    const chosen = aside.find((copy) => fieldOf(copy.name) === name);
    if (!chosen) return;
    setAside(aside.filter((copy) => copy !== chosen));
    if (useText) change(name as FieldName, chosen.value, true);
    keep.clear(chosen.name);
  }
  const conflicts = Object.fromEntries(aside.toReversed().map((copy) => [fieldOf(copy.name), copy.value]));

  const save: SaveInfo = status
    ? {
        phase: status.kind === "error" ? "failed" : Object.keys(others).length ? "unsaved" : status.kind,
        savedAt,
        manual: false,
        error: status.message ?? null,
        onRetry: failing ? queue.retry : undefined,
      }
    : IDLE;

  return { draft, errors, save, conflicts, others, resolveConflict, change, commit };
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

function valueOf(project: Project, name: string): unknown {
  const [head, sub] = name.split(".");
  return head === "frontMatter" ? project.frontMatter[sub as keyof FrontMatter] : project[head as keyof Project];
}

function textValue(draft: Project, name: FieldName): string {
  const value = valueOf(draft, name);
  return typeof value === "string" ? value : "";
}

/** The server value of a field: the last one this page saw confirmed, else the one it loaded with. */
function serverValueOf(project: Project, acked: Map<string, unknown>, name: string): unknown {
  return acked.has(name) ? acked.get(name) : valueOf(project, name);
}

function applyEdit(draft: Project, name: FieldName, value: unknown): Project {
  const [head, sub] = name.split(".");
  if (head === "frontMatter") return { ...draft, frontMatter: { ...draft.frontMatter, [sub]: value } };
  return { ...draft, [head]: value };
}

function problemFor(name: FieldName, value: unknown): string | null {
  if (name === "targetWords" && typeof value === "string") return "Use a whole number, or leave it empty.";
  return plainProblems(projectUpdate, fieldPatch(name, value))[name] ?? null;
}
