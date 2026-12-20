import { useEffect, useRef, type MouseEvent } from "react";
import { popModal, pushModal } from "./modal-stack";

const FOCUSABLE =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

// Keeps a native <dialog> in step with an `open` prop. Modal dialogs use showModal, others use show.
export function useNativeDialog({ open, modal, focusOnOpen = false }: { open: boolean; modal: boolean; focusOnOpen?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  // Escape and close() both end here, so the modal stack and focus return stay right.
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const returnFocus = () => {
      const target = opener.current;
      opener.current = null;
      if (target?.isConnected) target.focus();
    };
    const onNativeClose = () => {
      popModal(dialog);
      returnFocus();
    };
    dialog.addEventListener("close", onNativeClose);
    return () => {
      dialog.removeEventListener("close", onNativeClose);
      popModal(dialog);
      // Taken off the page while open, which sends no close event.
      if (!dialog.isConnected) returnFocus();
    };
  }, []);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      const active = document.activeElement;
      opener.current = active instanceof HTMLElement ? active : null;
      if (modal) {
        dialog.showModal();
        pushModal(dialog);
      } else {
        dialog.show();
      }
      if (focusOnOpen) dialog.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, modal, focusOnOpen]);

  // iPhones lay the keyboard over the page without making it shorter, so the dialog moves up by what is covered.
  // Elsewhere the page itself shrinks and this stays 0. While zoomed in, the numbers say nothing about a keyboard.
  useEffect(() => {
    const dialog = ref.current;
    const view = window.visualViewport;
    if (!open || !dialog || !view) return;
    const fit = () => {
      const covered = view.scale > 1.01 ? 0 : Math.max(0, window.innerHeight - view.height - view.offsetTop);
      dialog.style.setProperty("--keyboard", `${Math.round(covered)}px`);
    };
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
    };
  }, [open]);

  const onClick = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === event.currentTarget) event.currentTarget.close();
  };

  return { ref, onClick };
}
