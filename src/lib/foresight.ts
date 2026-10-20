import { addDays } from "./calendar";
import { durationKey, weekdayOf, type Duration } from "./model-agent";

// «Вечер заранее»: for a guest who switched it on, the bot notices a habit
// ("пятница, Диана, 3 часа") and the day before offers that evening ready to
// go, one tap to start it. Nothing is booked and no model is asked until the
// guest taps. This file is the pure part: finding the habit.

export type PastEvening = { day: string; profileId: string | null; duration: string | null };

export type Habit = {
  /** The evening to offer, YYYY-MM-DD: tomorrow, on the habit's weekday. */
  day: string;
  weekday: number;
  /** The model chosen most often on that weekday, if any. */
  profileId: string | null;
  duration: Duration | null;
};

/** Evenings looked at: the last 120 days. A habit needs this many on one weekday. */
export const HABIT_WINDOW_DAYS = 120;
export const HABIT_MIN = 2;
/** The last such evening must be this recent, or the habit is over. */
export const HABIT_FRESH_DAYS = 45;

function mostCommon<T>(items: T[]): T | null {
  const n = new Map<T, number>();
  for (const x of items) n.set(x, (n.get(x) ?? 0) + 1);
  let best: T | null = null;
  let top = 0;
  for (const [x, c] of n)
    if (c > top) {
      best = x;
      top = c;
    }
  return best;
}

/**
 * The habit to offer today, or null. It is offered the day before the
 * weekday the guest booked at least HABIT_MIN times, the last time within
 * HABIT_FRESH_DAYS, and never when they already have a request for that day.
 */
export function habitFor(history: readonly PastEvening[], today: string): Habit | null {
  const tomorrow = addDays(today, 1);
  const since = addDays(today, -HABIT_WINDOW_DAYS);
  const past = history.filter((h) => /^\d{4}-\d{2}-\d{2}$/.test(h.day));
  if (past.some((h) => h.day === tomorrow)) return null;
  const wd = weekdayOf(tomorrow);
  const same = past.filter((h) => h.day >= since && h.day <= today && weekdayOf(h.day) === wd);
  if (same.length < HABIT_MIN) return null;
  const last = same
    .map((h) => h.day)
    .sort()
    .at(-1)!;
  if (last < addDays(today, -HABIT_FRESH_DAYS)) return null;
  return {
    day: tomorrow,
    weekday: wd,
    profileId: mostCommon(same.map((h) => h.profileId).filter((x): x is string => !!x)),
    duration: mostCommon(
      same.map((h) => durationKey(h.duration)).filter((x): x is Duration => !!x),
    ),
  };
}
