"use client";
import { useEffect, useState } from "react";
import { errorMessage } from "@/components/settings/actions";
import type { SavePreferences } from "@/components/settings/usePreferences";
import { Button, Field, Select } from "@/components/ui";
import { api } from "@/lib/api";
import type { FolderBackupStatus, Preferences } from "@/lib/types";
import { readableDate, readableSize } from "./drive";

type Hours = Preferences["folderBackupHours"];
const HOURS: Hours[] = [0, 6, 12, 24, 168];
const LABEL: Record<Hours, string> = { 0: "Off", 6: "Every 6 hours", 12: "Every 12 hours", 24: "Once a day", 168: "Once a week" };

export function FolderBackup({ prefs, save }: { prefs: Preferences; save: SavePreferences }) {
  // undefined until the server has answered
  const [status, setStatus] = useState<FolderBackupStatus | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<string | null>(null);

  const look = () =>
    api<FolderBackupStatus>("/api/backup-folder").then(setStatus, (caught) =>
      setError(errorMessage(caught, "Could not look up the backup folder. Refresh the page to try again.")),
    );

  useEffect(() => {
    void look();
  }, []);

  async function saveNow() {
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      setStatus(await api<FolderBackupStatus>("/api/backup-folder", { method: "POST" }));
      setNotice("Copy saved.");
    } catch (caught) {
      setError(errorMessage(caught, "Could not save a copy. Try again."));
      // The server keeps a note that the last try failed, so the message below can show it.
      void look();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3 border-t border-line pt-5">
      <h3 className="text-sm font-medium">Automatic copies on this computer</h3>
      <p className="text-sm text-ink-soft">
        Copies go in the “Longhand backups” folder in your home folder, unless you chose another. They are not encrypted. A copy on
        this computer does not help if the computer is lost, so keep another copy on a different disk or in Google Drive.
      </p>
      <Field label="Save copies automatically" hint="Only the newest 14 copies are kept.">
        <Select
          value={String(prefs.folderBackupHours)}
          onChange={(event) => void save({ folderBackupHours: Number(event.target.value) as Hours })}
        >
          {HOURS.map((hours) => (
            <option key={hours} value={hours}>
              {LABEL[hours]}
            </option>
          ))}
        </Select>
      </Field>
      {status && !status.ready && (
        <p className="text-sm text-ink-soft">
          No backup folder is set up, so copies cannot be saved. See “Copies in a folder” in docs/RUN-LOCALLY.md.
        </p>
      )}
      {status && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-ink-soft">Last copy</dt>
          <dd>
            {status.lastAt
              ? [readableDate(status.lastAt), status.lastBytes !== null && readableSize(status.lastBytes)].filter(Boolean).join(", ")
              : "None yet"}
          </dd>
        </dl>
      )}
      {status?.failed && (
        <p role="alert" className="text-sm text-danger">
          The last copy could not be saved. Check that the folder still exists and can be written to, then save a copy now.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="pointer-coarse:h-11" busy={busy} disabled={status?.ready !== true} onClick={() => void saveNow()}>
          Save a copy now
        </Button>
      </div>
      <p role="status" className="text-sm text-ink-soft empty:hidden">
        {busy ? "Saving a copy." : notice}
      </p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
