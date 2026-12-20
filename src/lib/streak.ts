const DAY_MS = 86_400_000;

/** Moves a YYYY-MM-DD day by whole days. Pure UTC, so daylight saving cannot shift it. */
function shift(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** The n days ending on `today`, oldest first. */
export function lastDays(today: string, n: number): string[] {
  return Array.from({ length: n }, (_, i) => shift(today, i - n + 1));
}

/** The Monday of the week that holds `today`. */
export function weekStart(today: string): string {
  const sinceMonday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  return shift(today, -sinceMonday);
}

/** Consecutive days with words, ending today, or yesterday while today is still empty. */
export function streak(days: Map<string, number>, today: string): number {
  const written = (day: string) => (days.get(day) ?? 0) > 0;
  let day = written(today) ? today : shift(today, -1);
  let count = 0;
  while (written(day)) {
    count++;
    day = shift(day, -1);
  }
  return count;
}
