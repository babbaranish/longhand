/** Next calls this once when the server starts, and not during a build. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startSchedule } = await import("./server/drive/schedule");
    startSchedule();
  }
}
