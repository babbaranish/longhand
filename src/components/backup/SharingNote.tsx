import { CircleAlert } from "lucide-react";
import { isShared } from "./drive";

/** Says who can open the folder when that is a risk, or when Google did not tell. */
export function SharingNote({ sharing }: { sharing: string }) {
  if (sharing === "UNKNOWN") {
    return (
      <p className="text-sm">
        Longhand could not check who can see this folder. To look yourself, open the folder in Google Drive and press Share.
        General access should say Restricted, and the list should show only people who may read your book.
      </p>
    );
  }
  if (!isShared(sharing)) return null;
  return (
    <div className="flex items-start gap-3 rounded-sm bg-danger-wash p-3 text-sm">
      <CircleAlert aria-hidden="true" size={16} strokeWidth={1.75} className="mt-0.5 shrink-0 text-danger" />
      <p className="min-w-0">
        <strong className="font-medium">Other people can open this folder.</strong> Anyone it is shared with, or who has its
        link, can read your unpublished book. In Google Drive, open Share and set General access to Restricted. Longhand
        works just as well with a private folder.
      </p>
    </div>
  );
}
