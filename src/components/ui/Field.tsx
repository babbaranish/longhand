"use client";

import { cloneElement, isValidElement, useId, type ReactNode } from "react";

type ControlProps = { id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean };

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  const generatedId = useId();
  const hintId = `${generatedId}-hint`;
  const errorId = `${generatedId}-error`;

  let control = children;
  if (isValidElement<ControlProps>(children)) {
    const { id, "aria-describedby": own } = children.props;
    const describedBy = [own, hint && hintId, error && errorId].filter(Boolean).join(" ") || undefined;
    control = cloneElement(children, {
      id: id ?? generatedId,
      "aria-describedby": describedBy,
      "aria-invalid": error ? true : children.props["aria-invalid"],
    });
  }
  const controlId = isValidElement<ControlProps>(children) ? (children.props.id ?? generatedId) : generatedId;

  return (
    <div className="grid gap-1.5">
      <label htmlFor={controlId} className="text-sm font-medium text-ink">
        {label}
      </label>
      {control}
      {hint && (
        <p id={hintId} className="text-sm text-ink-soft">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
