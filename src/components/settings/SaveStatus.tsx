import type { SaveState } from "./save-state";

/**
 * A sticky line that stays in view while the writer scrolls. Errors are announced at once. Saving and saved are
 * shown but not announced, so they do not interrupt. The first save after a failure is announced as recovery.
 */
export function SaveStatus({ state }: { state: SaveState }) {
  const visual = state.kind === "saving" ? "Saving" : state.kind === "saved" ? "Saved" : "";
  return (
    <>
      <div className="sticky top-0 z-10 bg-desk py-2 text-sm">
        {state.kind === "error" ? (
          <p role="alert" className="text-danger">
            {state.message}
          </p>
        ) : (
          <p aria-hidden="true" className="text-ink-soft">
            {visual}
          </p>
        )}
      </div>
      <p role="status" className="sr-only">
        {state.recovered ? "Changes saved again." : ""}
      </p>
    </>
  );
}
