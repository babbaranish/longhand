const FIRST = 30_000;
const EVERY = 5 * 60_000;

/** One timer for each process. On globalThis because Next may load this file more than once. */
const shared = globalThis as unknown as { longhandAutoBackup?: boolean };

/** Looks for automatic backups that are due, for as long as the server runs. */
export function startSchedule(): void {
  if (shared.longhandAutoBackup) return;
  shared.longhandAutoBackup = true;
  setTimeout(() => {
    void look();
    setInterval(look, EVERY).unref();
  }, FIRST).unref();
}

/** Never rejects. Each kind has its own try, so a failure in one never stops the other. */
async function look() {
  // Loaded here, so that the server does not wait for them to start.
  await tryEach("automatic backup", async () => {
    const { startDueBackups } = await import("@/server/services/drive");
    await startDueBackups();
  });
  await tryEach("folder backup", async () => {
    const { startDueFolderBackup } = await import("@/server/folder-backup");
    await startDueFolderBackup();
  });
}

async function tryEach(kind: string, job: () => Promise<void>) {
  try {
    await job();
  } catch (error) {
    const e = error as { name?: string; code?: string };
    // Name and code only: messages can carry titles, paths or addresses.
    console.error(kind, e?.name, e?.code);
  }
}
