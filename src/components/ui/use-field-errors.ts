"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import * as z from "zod";
import { plainProblems } from "@/lib/plain-message";

// Set here for every form with a schema of its own. Zod otherwise tries eval, which the page's security policy reports.
z.config({ jitless: true });

/**
 * When to show what is wrong in a form. A problem shows after leaving a field that was changed, or on submit, which
 * also moves to the first wrong field. It goes away while typing, as soon as it is fixed, and the field is then
 * `valid`. `refuse` shows what the server said about one field, until that field is changed. `values` are the form's own.
 *
 *   const { errors, valid, formProps } = useFieldErrors(projectCreate, { title });
 *   <form {...formProps((data) => create(data))}>
 *     <Field label="Title" error={errors.title} valid={valid.title}><Input name="title" value={title} onChange={...} /></Field>
 *
 * Each control's `name` is its path in the schema.
 */
export function useFieldErrors<T>(schema: z.ZodType<T>, values: Record<string, unknown>) {
  const [shown, setShown] = useState<readonly string[]>([]);
  // Fields whose problem was put right.
  const [fixed, setFixed] = useState<readonly string[]>([]);
  const [refused, setRefused] = useState<{ name: string; message: string } | null>(null);
  const form = useRef<HTMLFormElement | null>(null);
  const changed = useRef(new Set<string>());
  // Leaving a field by pressing a button: the message waits for the click, or it would move the button away from it.
  const pressing = useRef(false);
  const left = useRef<string[]>([]);

  const problems = plainProblems(schema, values);
  // Once fixed, a field is quiet again until it is left.
  if (shown.some((name) => !(name in problems))) {
    setFixed([...fixed, ...shown.filter((name) => !(name in problems))]);
    setShown(shown.filter((name) => name in problems));
  }

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const down = () => {
      pressing.current = true;
    };
    const up = () => {
      pressing.current = false;
      timer = setTimeout(() => {
        const names = left.current.splice(0);
        if (names.length > 0) setShown((prev) => [...prev, ...names]);
      });
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
    };
  }, []);

  function formProps(onValid: (data: T) => void) {
    return {
      noValidate: true,
      // Sent before the scripts are ready, a form without this puts a password in the address.
      method: "post" as const,
      onChange: (event: FormEvent<HTMLFormElement>) => {
        const name = nameOf(event.target);
        if (name) changed.current.add(name);
        if (refused?.name === name) setRefused(null);
      },
      onBlur: (event: { target: EventTarget }) => {
        const name = nameOf(event.target);
        if (!name || !changed.current.has(name)) return;
        if (pressing.current) left.current.push(name);
        else setShown((prev) => [...prev, name]);
      },
      onSubmit: (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        form.current = event.currentTarget;
        const result = schema.safeParse(values);
        if (result.success) {
          changed.current.clear();
          setFixed([]);
          setRefused(null);
          return onValid(result.data);
        }
        // Drawn first, so a screen reader that follows the focus finds the message.
        flushSync(() => setShown(Object.keys(problems)));
        focusFirst(event.currentTarget, (name) => name in problems);
      },
    };
  }

  function refuse(name: string, message: string) {
    flushSync(() => setRefused({ name, message }));
    focusFirst(form.current, (other) => other === name);
  }

  const errors: Partial<Record<string, string>> = Object.fromEntries(
    shown.filter((name) => name in problems).map((name) => [name, problems[name]]),
  );
  if (refused) errors[refused.name] = refused.message;
  // Emptying a field can also make it right. A tick would say too much there.
  const valid: Partial<Record<string, boolean>> = Object.fromEntries(
    fixed.filter((name) => values[name] && !(name in problems)).map((name) => [name, true]),
  );
  return { errors, valid, formProps, refuse };
}

function focusFirst(form: HTMLFormElement | null, wanted: (name: string) => boolean) {
  const control = Array.from(form?.elements ?? []).find((each) => wanted(nameOf(each) ?? ""));
  if (control instanceof HTMLElement) control.focus();
}

function nameOf(target: EventTarget | Element): string | null {
  return target instanceof Element ? target.getAttribute("name") : null;
}
