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

/** Never rejects. */
async function look() {
  try {
    // Loaded here, so that the server does not wait for it to start.
    const { startDueBackups } = await import("@/server/services/drive");
    await startDueBackups();
  } catch (error) {
    const e = error as { name?: string; code?: string };
    // Name and code only: messages can carry titles, paths or addresses.
    console.error("automatic backup", e?.name, e?.code);
  }
}
