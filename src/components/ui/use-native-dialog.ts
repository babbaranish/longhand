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
    const onNativeClose = () => {
      popModal(dialog);
      const target = opener.current;
      opener.current = null;
      if (target?.isConnected) target.focus();
    };
    dialog.addEventListener("close", onNativeClose);
    return () => {
      dialog.removeEventListener("close", onNativeClose);
      popModal(dialog);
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

  const onClick = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === event.currentTarget) event.currentTarget.close();
  };

  return { ref, onClick };
}
