"use client";

import { X } from "lucide-react";
import { useId, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "./cx";
import { IconButton } from "./IconButton";
import { useNativeDialog } from "./use-native-dialog";

// "left" and "right" are modal drawers. "bottom" is a modeless panel for phones: the page stays
// usable behind it. On a phone held sideways it stands at the right edge, where there is room for more than one field.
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

  // A modeless dialog gets no Escape from the browser, so it is handled here while focus is inside. What is open on
  // top of it, such as a menu or another dialog, closes alone.
  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if ((event.target as Element).closest("dialog") !== event.currentTarget) return;
    event.preventDefault();
    onClose();
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // React also passes on the close of a dialog opened from inside this one.
      onClose={(event) => { if (event.target === event.currentTarget) onClose(); }}
      onClick={bottom ? undefined : onClick}
      onKeyDown={bottom ? onKeyDown : undefined}
      className={cx(
        "m-0 flex-col overflow-hidden bg-raised p-0 text-ink shadow-float transition-[translate,opacity] duration-180 ease-out open:flex starting:opacity-0",
        bottom
          ? "inset-x-0 top-auto bottom-[var(--keyboard,0px)] h-[max(45dvh,min(18rem,100dvh-4rem))] max-h-[calc(100dvh-var(--keyboard,0px))] w-full max-w-none rounded-t-md border-t border-line starting:translate-y-full short:left-auto short:h-[calc(100dvh-var(--keyboard,0px))] short:w-[min(22rem,60vw)] short:rounded-none short:border-t-0 short:border-l short:starting:translate-x-full short:starting:translate-y-0"
          : cx(
              "h-[calc(100dvh-var(--keyboard,0px))] max-h-none w-[min(22rem,88vw)] max-w-none border-line backdrop:bg-(--scrim)",
              side === "left" ? "mr-auto ml-0 border-r starting:-translate-x-full" : "ml-auto mr-0 border-l starting:translate-x-full",
            ),
      )}
    >
      <div
        className={cx(
          "flex min-h-0 flex-1 flex-col pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]",
          !bottom && "pt-[env(safe-area-inset-top)]",
        )}
      >
        {/* Contents that bring their own padding have 16px of it, and the title stands above them. */}
        <div className={cx("flex shrink-0 items-center justify-between gap-3 pt-4 pb-3", padded ? "px-5" : "px-4")}>
          <h2 id={titleId} className="min-w-0 text-base font-semibold break-words">
            {title}
          </h2>
          <IconButton label="Close" onClick={onClose}>
            <X aria-hidden="true" size={18} strokeWidth={1.75} />
          </IconButton>
        </div>
        {/* Only this part scrolls, so the title and the way out stay in view. */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
          <div className={cx("min-w-0", padded && "px-5 pb-5")}>{children}</div>
        </div>
      </div>
    </dialog>
  );
}
