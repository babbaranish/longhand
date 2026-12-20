/** The desk before the book is on it. Stands in while the page loads and until the browser knows what was open last. */
export function Opening() {
  return (
    <div className="flex h-dvh flex-col">
      <p role="status" className="flex h-12 shrink-0 items-center px-4 text-sm text-ink-soft">Opening your book</p>
      <div aria-hidden="true" className="flex min-h-0 flex-1">
        <div className="w-72 bg-rail max-lg:hidden" />
        <div className="flex-1 bg-page" />
      </div>
    </div>
  );
}
