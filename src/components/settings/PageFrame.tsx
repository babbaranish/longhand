import Link from "next/link";
import type { ReactNode } from "react";

export interface SectionLink {
  id: string;
  label: string;
}

/** One left-aligned column for both settings pages. Section links sit beside it on wide screens only. */
export function PageFrame({
  backHref,
  backLabel,
  title,
  sections,
  children,
}: {
  backHref: string;
  backLabel: string;
  title: string;
  sections: SectionLink[];
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh gap-16 px-6 py-10 md:px-10">
      <nav aria-label="Sections" className="hidden w-40 shrink-0 lg:block">
        <ul className="sticky top-10 space-y-2 text-sm">
          {sections.map((section) => (
            <li key={section.id}>
              <a href={`#${section.id}`} className="text-ink-soft hover:text-ink">
                {section.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <main className="w-full max-w-[40rem] pb-24">
        <Link href={backHref} className="inline-flex items-center text-sm text-ink-soft hover:text-ink max-md:min-h-11">
          {backLabel}
        </Link>
        <h1 className="mt-8 font-serif text-3xl">{title}</h1>
        <div className="mt-8 space-y-14">{children}</div>
      </main>
    </div>
  );
}

export function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-10 space-y-5">
      <h2 id={`${id}-title`} tabIndex={-1} className="font-serif text-xl">
        {title}
      </h2>
      {children}
    </section>
  );
}
