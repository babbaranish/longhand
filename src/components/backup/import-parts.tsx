import type { ReactNode } from "react";

/** The button that was pressed is gone after a step, so focus goes to the new step. Outside a component, so it runs once. */
export const focusOnMount = (element: HTMLElement | null) => element?.focus();

export function StepTitle({ children }: { children: ReactNode }) {
  return (
    <h3 ref={focusOnMount} tabIndex={-1} className="font-serif text-lg wrap-anywhere outline-none">
      {children}
    </h3>
  );
}

/** The same footer as the Dialog's own, for steps that bring their own buttons. */
export function StepButtons({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 -mx-5 -mb-5 flex flex-wrap justify-end gap-2 bg-raised px-5 pt-1 pb-5 max-md:-mb-[max(1.25rem,env(safe-area-inset-bottom))] max-md:pb-[max(1.25rem,env(safe-area-inset-bottom))] [&_[data-variant=danger]]:bg-danger [&_[data-variant=danger]]:text-danger-ink [&_[data-variant=danger]]:hover:bg-danger/90">
      {children}
    </div>
  );
}

export function Problem({ children }: { children: string | null }) {
  return children && <p role="alert" className="text-sm text-danger wrap-anywhere">{children}</p>;
}

export const choiceRow = "flex items-start gap-3 text-sm touch:min-h-11 touch:items-center";
