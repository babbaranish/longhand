"use client";

import { useId, type ReactNode } from "react";
import { useNativeDialog } from "./use-native-dialog";

export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const titleId = useId();
  const { ref, onClick } = useNativeDialog({ open, modal: true });

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={onClick}
      className="m-auto max-h-[85dvh] w-full max-w-[30rem] overflow-y-auto rounded-md border border-line bg-raised p-0 text-ink shadow-float backdrop:bg-(--scrim) transition-[translate,opacity] duration-150 ease-out starting:translate-y-2 starting:opacity-0 max-md:mt-auto max-md:mb-0 max-md:max-w-none max-md:rounded-b-none"
    >
      <div className="grid gap-4 p-5">
        <h2 id={titleId} className="text-base font-semibold">
          {title}
        </h2>
        {children}
        {footer && (
          <div className="flex justify-end gap-2 [&_[data-variant=danger]]:bg-danger [&_[data-variant=danger]]:text-danger-ink [&_[data-variant=danger]]:hover:bg-danger/90">
            {footer}
          </div>
        )}
      </div>
    </dialog>
  );
}
