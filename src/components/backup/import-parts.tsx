import type { ReactNode } from "react";
import { counted, number } from "@/components/shelf/format";
import type { ImportResult } from "@/lib/types";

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

type Restored = Omit<ImportResult, "projectIds" | "theme">;

/** "3 books are on your shelf, 1 archived", or null when no book was added. */
export function shelfText(books: Restored["books"]): string | null {
  const archived = books.filter((book) => book.archived).length;
  const active = books.length - archived;
  if (books.length === 0) return null;
  if (active === 0) return `${counted(archived, "book")} ${archived === 1 ? "is" : "are"} archived`;
  return `${counted(active, "book")} ${active === 1 ? "is" : "are"} on your shelf${archived > 0 ? `, ${number(archived)} archived` : ""}`;
}

export const looseText = (count: number) => (count === 1 ? "1 character or note" : `${number(count)} characters and notes`);

/** What came along beside the books, or null. */
export function alsoText({ books, looseEntries, looseGoals, dictionaryWords, settings }: Restored): string | null {
  const things = [
    looseEntries > 0 && looseText(looseEntries),
    looseGoals > 0 && counted(looseGoals, "goal"),
    dictionaryWords > 0 && counted(dictionaryWords, "dictionary word"),
    settings && "your settings",
  ].filter(Boolean);
  return things.length > 0 ? `${books.length > 0 ? "Also added" : "Added"}: ${things.join(", ")}.` : null;
}

/** What an import did, in exact numbers. */
export function restoredText(result: Restored): string {
  const shelf = shelfText(result.books);
  return [shelf && `${shelf}.`, alsoText(result)].filter(Boolean).join(" ") || "Everything in this file was here already.";
}

export const choiceRow = "flex items-start gap-3 text-sm touch:min-h-11 touch:items-center";
