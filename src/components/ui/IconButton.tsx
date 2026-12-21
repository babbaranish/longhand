"use client";

import type { ComponentProps, ReactNode } from "react";
import { useId, useState } from "react";
import { cx } from "./cx";

type IconButtonProps = Omit<ComponentProps<"button">, "aria-label"> & {
  label: string;
  active?: boolean;
  /** The keys that do the same, as the writer reads them. The tooltip shows them after the name. */
  keys?: ReactNode;
};

// The tooltip is a sibling shown through peer selectors, so it never shifts layout.
// Escape hides it until the pointer leaves or focus moves away.
export function IconButton({
  label,
  active,
  keys,
  className,
  type = "button",
  onKeyDown,
  onPointerLeave,
  onBlur,
  children,
  ...rest
}: IconButtonProps) {
  const [tipHidden, setTipHidden] = useState(false);
  const keysId = useId();

  return (
    <span className="relative inline-flex">
      <button
        type={type}
        aria-label={label}
        aria-describedby={keys ? keysId : undefined}
        aria-pressed={active}
        className={cx(
          "peer inline-flex size-9 shrink-0 items-center justify-center rounded-sm border border-transparent text-ink forced-colors:border-[ButtonText] transition-[background-color,color,border-color] duration-150 ease-out hover:bg-ink/8 active:bg-ink/12 disabled:cursor-not-allowed disabled:opacity-50 touch:size-11",
          active && "border-green bg-green-wash text-green",
          className,
        )}
        onKeyDown={(event) => {
          if (event.key === "Escape") setTipHidden(true);
          onKeyDown?.(event);
        }}
        onPointerLeave={(event) => {
          setTipHidden(false);
          onPointerLeave?.(event);
        }}
        onBlur={(event) => {
          setTipHidden(false);
          onBlur?.(event);
        }}
        {...rest}
      >
        {children}
      </button>
      <span
        aria-hidden="true"
        className={cx(
          "pointer-events-none invisible absolute top-full left-1/2 z-20 mt-1.5 -translate-x-1/2 rounded-sm bg-ink px-2 py-1 text-xs whitespace-nowrap text-page opacity-0 shadow-lift transition-[opacity,visibility] duration-150 ease-out peer-hover:visible peer-hover:opacity-100 peer-focus-visible:visible peer-focus-visible:opacity-100",
          tipHidden && "invisible! opacity-0!",
        )}
      >
        {label}
        {keys && <span id={keysId} className="ml-2">{keys}</span>}
      </span>
    </span>
  );
}
