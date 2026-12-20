import { cx } from "@/components/ui/cx";
import type { Entry } from "@/lib/types";

/** The picture of a character, or the first letter of the name. The name is always written beside it. */
export function Portrait({ entry, className }: { entry: Entry; className: string }) {
  const assetId = entry.data.portraitAssetId;
  // Portraits are small local files at a size set by the parent, so next/image adds nothing here.
  // eslint-disable-next-line @next/next/no-img-element
  if (assetId) return <img src={`/api/assets/${assetId}`} alt="" className={cx("shrink-0 rounded-sm object-cover", className)} />;
  return (
    <span
      aria-hidden="true"
      className={cx("flex shrink-0 items-center justify-center rounded-sm border border-line font-serif text-ink-soft", className)}
    >
      {[...entry.title.trim()][0]?.toUpperCase() ?? "-"}
    </span>
  );
}
