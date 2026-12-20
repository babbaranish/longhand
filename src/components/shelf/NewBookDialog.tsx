"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { Button, Dialog, Field, Input, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { CLOTHS, PROJECT_TYPES, type Cloth, type Project, type ProjectType } from "@/lib/types";
import { number, parseTarget, SUGGESTED_TARGETS, TYPE_LABELS } from "./format";

const CLOTH_LABELS: Record<Cloth, string> = {
  bottle: "Bottle green", oxblood: "Oxblood", navy: "Navy", ochre: "Ochre", plum: "Plum", slate: "Slate",
};

export function NewBookDialog({
  open,
  onClose,
  firstCloth,
}: {
  open: boolean;
  onClose: () => void;
  firstCloth: Cloth;
}) {
  const router = useRouter();
  const formId = useId();
  const [title, setTitle] = useState("");
  const [type, setType] = useState<ProjectType>("novel");
  // null until the writer types one, so the suggestion can follow the type.
  const [typedTarget, setTypedTarget] = useState<string | null>(null);
  const [cloth, setCloth] = useState(firstCloth);
  const [errors, setErrors] = useState<{ title?: string; target?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const target = typedTarget ?? number(SUGGESTED_TARGETS[type]);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const targetWords = parseTarget(target);
    const found = {
      title: title.trim() ? undefined : "Give the book a title. You can change it later.",
      target: targetWords === undefined ? "Use a whole number up to 5,000,000, or leave it empty." : undefined,
    };
    setErrors(found);
    if (found.title || found.target) return;

    setBusy(true);
    try {
      const project = await api<Project>("/api/projects", { body: { title, type, targetWords, cloth } });
      // Stays busy until the new book replaces this page.
      router.push(`/projects/${project.id}`);
    } catch (error) {
      setErrors({ form: (error as Error).message });
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New book"
      footer={
        <>
          <Button variant="quiet" onClick={onClose}>Cancel</Button>
          <Button type="submit" form={formId} busy={busy}>{busy ? "Starting the book" : "Start writing"}</Button>
        </>
      }
    >
      <form id={formId} onSubmit={create} noValidate className="grid gap-4">
        <Field label="Title" error={errors.title}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} autoComplete="off" autoFocus />
        </Field>
        <div className="grid items-start gap-4 md:grid-cols-2">
          <Field label="Type">
            <Select value={type} onChange={(e) => setType(e.target.value as ProjectType)}>
              {PROJECT_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
            </Select>
          </Field>
          <Field label="Target words" hint="Leave empty for no target." error={errors.target}>
            <Input
              value={target}
              onChange={(e) => setTypedTarget(e.target.value)}
              inputMode="numeric"
              autoComplete="off"
              className="tabular-nums"
            />
          </Field>
        </div>
        <fieldset>
          <legend className="text-sm font-medium">Cloth colour</legend>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            {CLOTHS.map((name) => (
              <input
                key={name}
                type="radio"
                name="cloth"
                value={name}
                checked={cloth === name}
                onChange={() => setCloth(name)}
                aria-label={CLOTH_LABELS[name]}
                title={CLOTH_LABELS[name]}
                style={{ background: `var(--cloth-${name})` }}
                className="h-14 w-11 shrink-0 cursor-pointer appearance-none rounded-sm outline-offset-2 forced-color-adjust-none checked:outline-2 checked:outline-ink focus-visible:outline-offset-[5px] focus-visible:outline-green"
              />
            ))}
          </div>
          <p className="mt-2 text-sm text-ink-soft">{CLOTH_LABELS[cloth]}</p>
        </fieldset>
        {errors.form && <p role="alert" className="text-sm text-danger">{errors.form}</p>}
      </form>
    </Dialog>
  );
}
