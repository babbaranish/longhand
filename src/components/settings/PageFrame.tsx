import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "@/components/ui/cx";

export interface SectionLink {
  id: string;
  label: string;
}

/**
 * One left-aligned column for both settings pages. Section links sit beside it on wide screens. Elsewhere they are a
 * row above it that scrolls sideways, and that stays in view together with `status`, the save line, when there is one.
 */
export function PageFrame({
  backHref,
  backLabel,
  title,
  sections,
  status,
  children,
}: {
  backHref: string;
  backLabel: string;
  title: string;
  sections: SectionLink[];
  status?: ReactNode;
  children: ReactNode;
}) {
  return (
    // Clipped, so a tooltip near the edge does not make the page scroll sideways.
    <div className="min-h-dvh overflow-x-clip px-4 py-10 sm:px-6 md:px-10 lg:flex lg:gap-16">
      <nav aria-label="Sections" className="hidden w-40 shrink-0 lg:block">
        <ul className="sticky top-10 grid text-sm">
          {sections.map((section) => (
            <li key={section.id}>
              <a href={`#${section.id}`} className="flex min-h-8 items-center text-ink-soft hover:text-ink touch:min-h-11">
                {section.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <main className="w-full max-w-[40rem] min-w-0 pb-24">
        <Link href={backHref} className="inline-flex items-center text-sm text-ink-soft hover:text-ink touch:min-h-11">
          {backLabel}
        </Link>
        <h1 className="mt-8 font-serif text-3xl break-words max-md:mt-4">{title}</h1>
        <div className={cx("mt-4 bg-desk", status ? "sticky top-0 z-10" : null)}>
          <div className="relative -mx-4 border-b border-line sm:-mx-6 md:-mx-10 lg:hidden">
            <nav aria-label="Sections" className="scroll-pr-12 overflow-x-auto overscroll-x-contain">
              <ul className="flex w-max gap-5 pr-12 pl-4 text-sm sm:pl-6 md:pl-10">
                {sections.map((section) => (
                  <li key={section.id}>
                    <a
                      href={`#${section.id}`}
                      className="flex min-h-11 min-w-11 items-center whitespace-nowrap text-ink-soft hover:text-ink focus-visible:-outline-offset-2"
                    >
                      {section.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
            {/* Fades out a link at the edge, to show that there are more. The room after the last one keeps that one clear. */}
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-12 bg-linear-to-r from-transparent to-desk forced-colors:hidden" />
          </div>
          {status}
        </div>
        <div className="mt-6 space-y-10 [&>section+section]:border-t [&>section+section]:border-line [&>section+section]:pt-10">
          {children}
        </div>
      </main>
    </div>
  );
}

export function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-28 space-y-5 lg:scroll-mt-16">
      <h2 id={`${id}-title`} tabIndex={-1} className="font-serif text-xl">
        {title}
      </h2>
      {children}
    </section>
  );
}
