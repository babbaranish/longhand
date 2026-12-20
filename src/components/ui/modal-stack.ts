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

export function topModal(): HTMLDialogElement | null {
  return stack[stack.length - 1] ?? null;
}
