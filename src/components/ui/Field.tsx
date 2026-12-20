"use client";

import { Check, CircleAlert } from "lucide-react";
import { cloneElement, isValidElement, useId, type ReactNode } from "react";

type ControlProps = {
  id?: string;
  value?: unknown;
  maxLength?: number;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  "aria-required"?: boolean;
};

// The mark and the tick sit beside the label, not in it, so the control's name is the label alone.
export function Field({
  label,
  hint,
  error,
  required,
  valid,
  maxLength,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  /** The entry was checked and is right. */
  valid?: boolean;
  /** Shows how many characters are left near this limit. Unlike the input's own maxLength, it never cuts text. */
  maxLength?: number;
  children: ReactNode;
}) {
  const generatedId = useId();
  const hintId = `${generatedId}-hint`;
  const errorId = `${generatedId}-error`;
  const countId = `${generatedId}-count`;
  const validId = `${generatedId}-valid`;

  const own = isValidElement<ControlProps>(children) ? children.props : {};
  const controlId = own.id ?? generatedId;
  const count = charactersLeft(own.value, maxLength ?? own.maxLength);
  const showValid = Boolean(valid && !error);

  let control = children;
  if (isValidElement<ControlProps>(children)) {
    const describedBy = [
      own["aria-describedby"], error && errorId, hint && hintId, count && countId, showValid && validId,
    ];
    control = cloneElement(children, {
      id: controlId,
      "aria-describedby": describedBy.filter(Boolean).join(" ") || undefined,
      "aria-invalid": error ? true : own["aria-invalid"],
      "aria-required": required || own["aria-required"],
    });
  }

  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <div className="flex items-center gap-1 text-sm">
        <label htmlFor={controlId} className="min-w-0 font-medium text-ink">
          {label}
        </label>
        {required && (
          <span aria-hidden="true" className="text-ink-soft">
            *
          </span>
        )}
        {showValid && (
          <span className="ml-auto shrink-0 text-green">
            <Check aria-hidden="true" size={16} strokeWidth={2} />
            <span id={validId} className="sr-only">
              Looks right
            </span>
          </span>
        )}
      </div>
      {control}
      {error && (
        <p id={errorId} role="alert" className="flex items-start gap-1.5 text-sm text-danger">
          <CircleAlert aria-hidden="true" size={16} strokeWidth={1.75} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </p>
      )}
      {(hint || count) && (
        <div className="flex items-start justify-between gap-4 text-sm text-ink-soft">
          {hint && (
            <p id={hintId} className="min-w-0 break-words">
              {hint}
            </p>
          )}
          {count && (
            <p id={countId} className="ml-auto shrink-0 tabular-nums">
              {count}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Words for the counter once a tenth of the limit is left (at most 100 characters), otherwise null. */
function charactersLeft(value: unknown, limit: number | undefined): string | null {
  if (limit === undefined || typeof value !== "string") return null;
  const left = limit - value.length;
  if (left > Math.min(100, limit / 10)) return null;
  const amount = Math.abs(left).toLocaleString("en");
  return left < 0 ? `${amount} too many` : `${amount} left`;
}
