const HOUR = 60 * 60 * 1000;

export interface BackupTimes {
  autoHours: number;
  /** when this folder was connected */
  connectedAt: Date;
  /** when the last backup of everything started. What was written after that is not in it. */
  lastBackupAt: Date | null;
  /** when the last automatic one failed, if none worked since */
  failedAt: Date | null;
}

/** When the next automatic backup is due: at once without an earlier one, and an hour after one that failed. */
export function nextBackup({ autoHours, connectedAt, lastBackupAt, failedAt }: BackupTimes): Date {
  const due = lastBackupAt ? lastBackupAt.getTime() + autoHours * HOUR : connectedAt.getTime();
  return new Date(Math.max(due, failedAt ? failedAt.getTime() + HOUR : 0));
}

export const isDue = (times: BackupTimes, now: Date) => nextBackup(times) <= now;
