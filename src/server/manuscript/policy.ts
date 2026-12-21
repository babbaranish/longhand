import { localDay } from "@/lib/words";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The writer's own date counts towards daily words, unless their clock is clearly wrong. */
export function acceptDay(day: string, now = new Date()): string {
  const today = localDay(now);
  return Math.abs(Date.parse(day) - Date.parse(today)) <= 2 * DAY ? day : today;
}

/** The writer's local day at a moment, from what `getTimezoneOffset` says in their browser. Without it, the server's own. */
export const writerDay = (at: Date, offset = at.getTimezoneOffset()): string =>
  new Date(at.getTime() - offset * MINUTE).toISOString().slice(0, 10);

/** How many of `words` are missing from `others`. Moved words are not missing. */
function countMissing(words: string[], others: string[]): number {
  const left = new Map<string, number>();
  for (const word of others) left.set(word, (left.get(word) ?? 0) + 1);
  let missing = 0;
  for (const word of words) {
    const count = left.get(word) ?? 0;
    if (count > 0) left.set(word, count - 1);
    else missing++;
  }
  return missing;
}

const split = (text: string) => text.split(/\s+/).filter(Boolean);

/** Fewer words than this can be lost for good when they are typed and removed between two versions. */
export const WORTH_KEEPING = 20;

/**
 * Whether the text about to be overwritten must be kept as an automatic version: every 10 minutes, and whenever words
 * are removed while the text holds more than a few that the newest version lacks. Once it is kept, removing more of it
 * asks for nothing new, so deleting bit by bit makes one version.
 */
export function needsAutoVersion(args: {
  previous: string;
  next: string;
  newest: { createdAt: Date; text: () => string } | null;
  now: Date;
}): boolean {
  if (args.previous === "") return false;
  if (!args.newest || Math.abs(args.now.getTime() - args.newest.createdAt.getTime()) > 10 * MINUTE) return true;
  const previous = split(args.previous);
  const next = split(args.next);
  // Finishing a half-typed word swaps one word for another, which is not a removal.
  if (next.length >= previous.length && countMissing(previous, next) <= WORTH_KEEPING) return false;
  return countMissing(previous, split(args.newest.text())) > WORTH_KEEPING;
}

/** All from the last day, then the newest of each hour for 14 days, of each day for a year, and of each week after that. */
export function autoVersionsToPrune(versions: { id: string; createdAt: Date }[], now: Date): string[] {
  const seen = new Set<string>();
  return [...versions]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .filter(({ createdAt }) => {
      const time = createdAt.getTime();
      const age = now.getTime() - time;
      if (age <= DAY) return false;
      const size = age <= 14 * DAY ? HOUR : age <= 365 * DAY ? DAY : 7 * DAY;
      const slot = `${size} ${Math.floor(time / size)}`;
      if (seen.has(slot)) return true;
      seen.add(slot);
      return false;
    })
    .map((version) => version.id);
}
