"use client";

import type { ComponentProps } from "react";
import { cx } from "./cx";

type Variant = "primary" | "quiet" | "outline" | "danger";
type Size = "md" | "sm";

type ButtonProps = ComponentProps<"button"> & { variant?: Variant; size?: Size; busy?: boolean };

// The border is transparent normally so forced-colors mode can draw the button's edge.
const base =
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-sm border border-transparent font-medium forced-colors:border-[ButtonText] transition-[background-color,color] duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-50";

const variants: Record<Variant, string> = {
  primary: "bg-green text-green-ink hover:bg-green/90",
  quiet: "text-ink hover:bg-ink/8 active:bg-ink/12",
  outline: "border-line-strong! text-ink hover:bg-ink/8 active:bg-ink/12",
  danger: "text-danger hover:bg-danger-wash",
};

const sizes: Record<Size, string> = {
  md: "h-9 px-3.5 text-sm touch:h-11",
  sm: "h-7 px-2.5 text-xs touch:h-11 touch:min-w-11",
};

// Busy keeps focus on the button, unlike `disabled`, and blocks the click and any form submit.
export function Button({
  variant = "primary",
  size = "md",
  busy,
  disabled,
  className,
  type = "button",
  onClick,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      data-variant={variant}
      className={cx(base, variants[variant], sizes[size], busy && "cursor-progress", className)}
      onClick={(event) => {
        if (busy) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
      {...rest}
    >
      {children}
    </button>
  );
}
