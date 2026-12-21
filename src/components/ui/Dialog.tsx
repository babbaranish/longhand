"use client";

import { useId, type ReactNode } from "react";
import { cx } from "./cx";
import { useNativeDialog } from "./use-native-dialog";

// Nearly the whole screen on a phone held sideways, and never under the on-screen keyboard.
// The box scrolls as one. The footer sticks to its bottom edge, so it stays in reach however little room is left.
export const dialogBox =
  "m-auto bottom-[var(--keyboard,0px)] max-h-[calc(max(85dvh,min(100dvh,30rem))-var(--keyboard,0px))] w-full max-w-[30rem] scroll-pb-20 overflow-y-auto overscroll-contain rounded-md border border-line bg-raised p-0 text-ink shadow-float backdrop:bg-(--scrim) max-md:mb-0 max-md:max-w-none max-md:rounded-b-none";

export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  /** Room for two columns of text. */
  wide?: boolean;
}) {
  const titleId = useId();
  const { ref, onClick } = useNativeDialog({ open, modal: true });

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // React also passes on the close of a dialog opened from inside this one.
      onClose={(event) => { if (event.target === event.currentTarget) onClose(); }}
      onClick={onClick}
      className={cx(dialogBox, wide && "md:max-w-[min(72rem,calc(100vw-2rem))]", "transition-[translate,opacity] duration-150 ease-out starting:translate-y-2 starting:opacity-0")}
    >
      <div className="grid gap-4 p-5 max-md:pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <h2 id={titleId} className="text-base font-semibold">
          {title}
        </h2>
        {children}
        {footer && (
          <div className="sticky bottom-0 -mx-5 -mb-5 flex flex-wrap justify-end gap-2 bg-raised px-5 pt-1 pb-5 max-md:-mb-[max(1.25rem,env(safe-area-inset-bottom))] max-md:pb-[max(1.25rem,env(safe-area-inset-bottom))] [&_[data-variant=danger]]:bg-danger [&_[data-variant=danger]]:text-danger-ink [&_[data-variant=danger]]:hover:bg-danger/90">
            {footer}
          </div>
        )}
      </div>
    </dialog>
  );
}
