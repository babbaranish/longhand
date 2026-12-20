"use client";

import type { ComponentProps } from "react";
import { cx } from "./cx";

// Every state of a control, light and dark. The wrong state also gets a thicker edge, so it is not colour alone.
// Text is 16px on touch so iPhones do not zoom on focus.
const control =
  "w-full min-w-0 rounded-sm border border-line-strong bg-raised px-3 text-sm text-ink transition-[border-color,background-color] duration-150 ease-out touch:text-base hover:border-ink-soft focus:border-green disabled:cursor-not-allowed disabled:border-line disabled:bg-transparent disabled:text-ink-soft disabled:opacity-100 aria-invalid:border-danger aria-invalid:inset-ring aria-invalid:inset-ring-danger forced-colors:aria-invalid:border-2";

// A select also counts as read-only in CSS, so only text controls get this.
const readOnly = "read-only:border-line read-only:bg-transparent";

// Shared with Select.
export const fieldBox = `h-9 touch:h-11 ${control}`;

export function Input({ className, ...rest }: ComponentProps<"input">) {
  return <input className={cx(fieldBox, readOnly, className)} {...rest} />;
}

/** The browser's own date picker. The value is "2026-12-20", or "" when empty or not a full date yet. */
export function DateInput({ className, ...rest }: Omit<ComponentProps<"input">, "type">) {
  return (
    <input
      type="date"
      // Safari on iPhone otherwise draws its own pill with the date in the middle.
      className={cx(fieldBox, readOnly, "appearance-none tabular-nums [&::-webkit-date-and-time-value]:text-left", className)}
      {...rest}
    />
  );
}

export function Textarea({ className, ...rest }: ComponentProps<"textarea">) {
  return (
    <textarea
      className={cx("field-sizing-content min-h-24 resize-none py-2", control, readOnly, className)}
      {...rest}
    />
  );
}
