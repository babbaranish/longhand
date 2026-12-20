"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, DateInput, Dialog, Field, Input, Select, useFieldErrors, useToast } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { isPast, isRecurring, PAST_DUE } from "@/lib/goals";
import { GOAL_KINDS, type Goal, type GoalKind } from "@/lib/types";
import { goalCreate } from "@/lib/validation";
import { count } from "./goal-text";
import { notSaved, type GoalPatch, type NewGoal } from "./use-goals";

const KIND_LABELS: Record<GoalKind, string> = {
  daily: "Words every day",
  weekly: "Words every week",
  monthly: "Words every month",
  chapter: "Finish a chapter or scene",
  book: "Finish the book",
  milestone: "A milestone of your own",
};
const WORDS_HINTS: Partial<Record<GoalKind, string>> = {
  chapter: "Leave empty to reach it when the chapter is marked as done.",
  book: "Leave empty to count the chapters marked as done.",
  milestone: "Words in the whole book. Leave empty to complete it yourself.",
};
const MAX_DAILY = 100_000;

/** null when empty, and NaN for text that is not a number, which the form then refuses. */
const toNumber = (text: string) => (text.trim() ? Number(text.replace(/[\s,]/g, "")) : null);

export interface GoalFormProps {
  /** null for a new goal */
  goal: Goal | null;
  name: string | null;
  firstKind: GoalKind;
  projectId: string;
  /** chapters and scenes by id, in the order of the book */
  chapters: Map<string, string>;
  openNodeId: string | null;
  hasBookGoal: boolean;
  /** words a day in every book, 0 when off */
  dailyGoal: number;
  today: string;
  onClose(): void;
  onCreate(goal: NewGoal): Promise<unknown>;
  onEdit(goal: Goal, patch: GoalPatch): Promise<unknown>;
  onDailyGoal(words: number): Promise<unknown>;
}

/** Stays mounted while closed, so that the focus goes back to the button that opened it. */
export function GoalDialog({ open, ...form }: GoalFormProps & { open: boolean }) {
  return (
    <Dialog open={open} onClose={form.onClose} title={form.goal ? "Edit goal" : "Add a goal"}>
      {open && <GoalForm {...form} />}
    </Dialog>
  );
}

function GoalForm(p: GoalFormProps) {
  const { goal } = p;
  const [kind, setKind] = useState<GoalKind>(goal?.kind ?? p.firstKind);
  const [everyBook, setEveryBook] = useState(goal ? goal.projectId === null : true);
  const [nodeId, setNodeId] = useState(goal?.nodeId ?? (p.openNodeId && p.chapters.has(p.openNodeId) ? p.openNodeId : ""));
  const [title, setTitle] = useState(goal?.title ?? "");
  const [words, setWords] = useState(goal?.targetWords ? count(goal.targetWords) : "");
  const [dueOn, setDueOn] = useState(goal?.dueOn ?? "");
  const [halfDate, setHalfDate] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  // The dialog can be closed while the goal is still being saved.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const recurring = isRecurring({ kind });
  const everyBookDaily = kind === "daily" && everyBook;
  // A milestone for every book can only be finished by hand.
  const asksWords = !(goal?.kind === "milestone" && goal.projectId === null);
  const fields = {
    title: kind === "milestone" ? title : goal?.title ?? "",
    targetWords: asksWords ? toNumber(words) : null,
    dueOn: recurring ? null : dueOn || null,
  };
  // An old goal whose day has passed can still be edited.
  const schema = goalCreate.refine(({ dueOn: due }) => !isPast(due, goal?.dueOn ?? null, p.today), { path: ["dueOn"], message: PAST_DUE });
  const { errors, valid, formProps, refuse } = useFieldErrors(schema, {
    ...fields,
    kind,
    // The daily goal for every book is not stored with the others, but its number follows the same rules.
    projectId: recurring && everyBook && !everyBookDaily ? null : p.projectId,
    nodeId: kind === "chapter" ? nodeId || null : null,
  });

  async function submit(input: NewGoal) {
    if (busy) return;
    if (everyBookDaily && input.targetWords! > MAX_DAILY) return refuse("targetWords", `Use ${count(MAX_DAILY)} words a day or fewer.`);
    setProblem(null);
    setBusy(true);
    try {
      if (everyBookDaily) await p.onDailyGoal(input.targetWords!);
      else if (goal) await p.onEdit(goal, fields);
      else await p.onCreate(input);
      if (open.current) p.onClose();
    } catch (error) {
      if (!open.current) return toast(notSaved(error), { tone: "error" });
      setBusy(false);
      // The day can have changed while the form was open.
      if (error instanceof ApiError && error.message === PAST_DUE) refuse("dueOn", PAST_DUE);
      else setProblem(notSaved(error));
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    // A half filled date reads as empty, so it would be dropped without a word.
    const due = event.currentTarget.elements.namedItem("dueOn");
    if (due instanceof HTMLInputElement && due.validity.badInput) {
      event.preventDefault();
      setHalfDate(true);
      due.focus();
    } else formProps((input) => void submit(input)).onSubmit(event);
  }

  return (
    <form {...formProps(() => undefined)} onSubmit={onSubmit} className="grid gap-4">
      {goal ? (
        <p className="text-sm text-ink-soft wrap-anywhere">{p.name}</p>
      ) : (
        <Field label="Goal">
          <Select name="kind" value={kind} onChange={(event) => setKind(event.target.value as GoalKind)}>
            {GOAL_KINDS.map((k) => {
              const taken = k === "book" && p.hasBookGoal;
              const missing = k === "chapter" && p.chapters.size === 0;
              return (
                <option key={k} value={k} disabled={taken || missing}>
                  {KIND_LABELS[k] + (taken ? " (already added)" : missing ? " (no chapters yet)" : "")}
                </option>
              );
            })}
          </Select>
        </Field>
      )}
      {!goal && recurring && (
        <Field label="Count words in">
          <Select value={everyBook ? "all" : "book"} onChange={(event) => setEveryBook(event.target.value === "all")}>
            <option value="all">Every book</option>
            <option value="book">This book</option>
          </Select>
        </Field>
      )}
      {!goal && kind === "chapter" && (
        <Field label="Chapter or scene" required error={errors.nodeId} valid={valid.nodeId}>
          <Select name="nodeId" value={nodeId} onChange={(event) => setNodeId(event.target.value)}>
            <option value="">Choose one</option>
            {Array.from(p.chapters, ([id, label]) => <option key={id} value={id}>{label}</option>)}
          </Select>
        </Field>
      )}
      {kind === "milestone" && (
        <Field label="Name" required error={errors.title} valid={valid.title}>
          <Input name="title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} autoComplete="off" />
        </Field>
      )}
      {asksWords && (
        <Field
          label="Words"
          required={recurring}
          error={errors.targetWords}
          valid={valid.targetWords}
          hint={
            everyBookDaily && !goal && p.dailyGoal
              ? `This replaces your daily goal of ${count(p.dailyGoal)} for every book.`
              : WORDS_HINTS[kind]
          }
        >
          <Input
            name="targetWords" value={words} onChange={(event) => setWords(event.target.value)}
            inputMode="numeric" autoComplete="off" className="tabular-nums"
          />
        </Field>
      )}
      {!recurring && (
        <Field
          label="Due date" hint="Leave empty for no due date."
          error={halfDate ? "Choose a full date, or clear it." : errors.dueOn} valid={valid.dueOn}
        >
          <DateInput
            name="dueOn" min={goal ? undefined : p.today} value={dueOn}
            onChange={(event) => {
              setHalfDate(false);
              setDueOn(event.target.value);
            }}
            // Finishing or clearing the last part of a half filled date changes no value, so onChange may not come.
            onBlur={(event) => setHalfDate(event.target.validity.badInput)}
          />
        </Field>
      )}
      {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="quiet" onClick={p.onClose}>Cancel</Button>
        <Button type="submit" busy={busy}>{goal ? "Save goal" : "Add goal"}</Button>
      </div>
    </form>
  );
}
