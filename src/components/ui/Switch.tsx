"use client";

import type { ComponentProps } from "react";
import { cx } from "./cx";

type SwitchProps = Omit<ComponentProps<"button">, "onChange" | "role"> & {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
};

export function Switch({ checked, onChange, label, className, type = "button", ...rest }: SwitchProps) {
  return (
    <button
      type={type}
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cx(
        "flex min-h-9 w-full items-center justify-between gap-4 text-left text-sm text-ink disabled:cursor-not-allowed disabled:opacity-50 max-md:min-h-11",
        className,
      )}
      {...rest}
    >
      <span>{label}</span>
      <span
        aria-hidden="true"
        className={cx(
          "relative inline-block h-5 w-9 shrink-0 rounded-sm border border-line-strong forced-colors:border-[ButtonText] transition-colors duration-150 ease-out",
          checked ? "border-green bg-green" : "bg-line-strong",
        )}
      >
        <span
          className={cx(
            "absolute top-0.5 left-0.5 size-4 rounded-[2px] border border-transparent bg-raised forced-colors:border-[ButtonText] transition-transform duration-150 ease-out",
            checked && "translate-x-4",
          )}
        />
      </span>
    </button>
  );
}
