"use client";
import { useRef, useState } from "react";
import { Button } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import type { Asset } from "@/lib/types";
import type { DraftForm } from "./useProjectDraft";

const MAX_BYTES = 15 * 1024 * 1024;

export function CoverField({ projectId, form }: { projectId: string; form: DraftForm }) {
  const coverId = form.draft.coverAssetId;
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    if (file.size > MAX_BYTES) {
      setError("Use an image under 15 MB.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const asset = await api<Asset>(`/api/assets?projectId=${projectId}`, { method: "POST", body: file });
      form.change("coverAssetId", asset.id, true);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Could not upload the image. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      {coverId ? (
        // eslint-disable-next-line @next/next/no-img-element -- served by our own asset route; the size is not stored on the project
        <img
          src={`/api/assets/${coverId}`}
          alt="Cover preview"
          // The shape of a cover on the shelf, so what is cut off there is cut off here.
          className="aspect-2/3 w-32 rounded-sm object-cover shadow-lift"
        />
      ) : (
        <p className="text-sm text-ink-soft">No cover image yet. Without one, your library shows the title on the cloth colour.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button ref={choose} variant="outline" busy={busy} onClick={() => input.current?.click()}>
          {coverId ? "Replace image" : "Choose image"}
        </Button>
        {coverId && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              form.change("coverAssetId", null, true);
              choose.current?.focus();
            }}
          >
            Remove cover
          </Button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        aria-label="Cover image"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void upload(file);
        }}
      />
      <p className="text-sm text-ink-soft">Tall images work best, about 2 by 3. Up to 15 MB.</p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
