"use client";

import { X } from "lucide-react";
import { useId, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "./cx";
import { IconButton } from "./IconButton";
import { useNativeDialog } from "./use-native-dialog";

// "left" and "right" are modal drawers. "bottom" is a modeless panel for phones: the page stays usable behind it.
export function Sheet({
  open,
  onClose,
  side,
  title,
  children,
  focusOnOpen = true,
  padded = true,
}: {
  open: boolean;
  onClose: () => void;
  side: "left" | "right" | "bottom";
  title: string;
  children: ReactNode;
  focusOnOpen?: boolean;
  padded?: boolean;
}) {
  const titleId = useId();
  const bottom = side === "bottom";
  const { ref, onClick } = useNativeDialog({ open, modal: !bottom, focusOnOpen });

  // A modeless dialog gets no Escape from the browser, so it is handled here while focus is inside.
  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    onClose();
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={bottom ? undefined : onClick}
      onKeyDown={bottom ? onKeyDown : undefined}
      className={cx(
        "m-0 max-h-none overflow-y-auto bg-raised p-0 text-ink shadow-float transition-[translate,opacity] duration-180 ease-out starting:opacity-0",
        bottom
          ? "inset-x-0 top-auto bottom-0 h-[45dvh] w-full max-w-none rounded-t-md border-t border-line starting:translate-y-full"
          : cx(
              "h-dvh w-[min(22rem,88vw)] max-w-none border-line backdrop:bg-(--scrim)",
              side === "left" ? "mr-auto ml-0 border-r starting:-translate-x-full" : "ml-auto mr-0 border-l starting:translate-x-full",
            ),
      )}
    >
      <div className="grid min-h-full content-start pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]">
        <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3">
          <h2 id={titleId} className="text-base font-semibold">
            {title}
          </h2>
          <IconButton label="Close" onClick={onClose}>
            <X aria-hidden="true" size={18} strokeWidth={1.75} />
          </IconButton>
        </div>
        <div className={cx("min-w-0", padded && "px-5 pb-5")}>{children}</div>
      </div>
    </dialog>
  );
}
