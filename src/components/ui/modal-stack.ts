// Open modal dialogs, newest last. Toasts render into the newest one, because elements outside a modal are inert.
let stack: HTMLDialogElement[] = [];
const listeners = new Set<() => void>();

function update(next: HTMLDialogElement[]) {
  stack = next;
  listeners.forEach((listener) => listener());
}

export function pushModal(dialog: HTMLDialogElement) {
  update([...stack.filter((item) => item !== dialog), dialog]);
}

export function popModal(dialog: HTMLDialogElement) {
  if (stack.includes(dialog)) update(stack.filter((item) => item !== dialog));
}

export function subscribeModals(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Closes the menu or dialog that is open inside another dialog, such as a drawer. False when there is none. */
export function closeInner(): boolean {
  const menu = document.querySelector<HTMLElement>('dialog[open] [role="menu"]:popover-open');
  if (menu) {
    menu.hidePopover();
    return true;
  }
  const dialog = [...document.querySelectorAll<HTMLDialogElement>("dialog[open] dialog[open]")].at(-1);
  dialog?.close();
  return dialog !== undefined;
}

export function topModal(): HTMLDialogElement | null {
  return stack[stack.length - 1] ?? null;
}
