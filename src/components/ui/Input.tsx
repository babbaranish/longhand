"use client";

import type { ComponentProps } from "react";
import { cx } from "./cx";

// Shared with Select. Text is 16px below md so iPhones do not zoom on focus.
export const fieldBox =
  "h-11 w-full min-w-0 rounded-sm border border-line-strong bg-raised px-3 text-base text-ink transition-[border-color] duration-150 ease-out md:h-9 md:text-sm disabled:opacity-50 aria-invalid:border-danger";

export function Input({ className, ...rest }: ComponentProps<"input">) {
  return <input className={cx(fieldBox, className)} {...rest} />;
}

export function Textarea({ className, ...rest }: ComponentProps<"textarea">) {
  return (
    <textarea
      className={cx(
        "field-sizing-content min-h-24 w-full min-w-0 resize-none rounded-sm border border-line-strong bg-raised px-3 py-2 text-base text-ink transition-[border-color] duration-150 ease-out md:text-sm disabled:opacity-50 aria-invalid:border-danger",
        className,
      )}
      {...rest}
    />
  );
}
