// Availability calendar helpers shared by the server, the profile page and the
// admin panel. Days are plain "YYYY-MM-DD" strings on the agency's calendar
// (Moscow time), so a date never shifts with the viewer's time zone.

export const CALENDAR_TZ = "Europe/Moscow";
/** How far ahead guests see the calendar and managers can mark busy days. */
export const CALENDAR_HORIZON_DAYS = 90;

export type BusyDaysByProfile = ReadonlyMap<string, ReadonlySet<string>>;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isDayKey(s: string): boolean {
  if (!DAY_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// Building an Intl formatter costs far more than using one, and a profile
// page formats a whole availability calendar: keep one per locale/options.
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, options);
    if (formatters.size < 200) formatters.set(key, f);
  }
  return f;
}

/** Today on the agency's calendar. */
export function todayKey(now = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return formatter("en-CA", {
    timeZone: CALENDAR_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Whether `day` is within [today, today + horizon). */
export function inHorizon(day: string, today: string, horizon = CALENDAR_HORIZON_DAYS): boolean {
  return isDayKey(day) && day >= today && day < addDays(today, horizon);
}

/**
 * Returns whether a profile is free on a requested day when a calendar entry
 * is available. Missing calendar data stays unknown rather than being treated
 * as confirmation of availability.
 */
export function profileAvailableOnDay(
  profileId: string,
  day: string,
  busyDaysByProfile: BusyDaysByProfile,
): boolean {
  return !busyDaysByProfile.get(profileId)?.has(day);
}

/** First day of the month containing `day`, shifted by `offset` months. */
export function monthStart(day: string, offset = 0): string {
  const [y, m] = day.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + offset, 1));
  return d.toISOString().slice(0, 10);
}

/**
 * A month as weeks starting on Monday. Cells outside the month are null so
 * the grid keeps its shape.
 */
export function monthGrid(first: string): (string | null)[][] {
  const start = new Date(`${first}T00:00:00Z`);
  const month = start.getUTCMonth();
  const lead = (start.getUTCDay() + 6) % 7; // Monday = 0
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (const d = new Date(start); d.getUTCMonth() === month; d.setUTCDate(d.getUTCDate() + 1))
    cells.push(d.toISOString().slice(0, 10));
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** The first free day from today on, or null when the whole horizon is busy. */
export function nextFreeDay(
  busy: ReadonlySet<string>,
  today: string,
  horizon = CALENDAR_HORIZON_DAYS,
): string | null {
  for (let i = 0; i < horizon; i++) {
    const d = addDays(today, i);
    if (!busy.has(d)) return d;
  }
  return null;
}

/** Intl locale for dates; Arabic keeps Latin digits to match the day grid. */
export function dateLocale(locale: string): string {
  return locale === "ru" ? "ru-RU" : locale === "ar" ? "ar-u-nu-latn" : "en-GB";
}

/** "14 октября" / "14 October" (with the weekday when asked). */
export function formatDay(day: string, locale: string, weekday = false): string {
  return formatter(dateLocale(locale), {
    day: "numeric",
    month: "long",
    ...(weekday ? { weekday: "short" } : {}),
    timeZone: "UTC",
  }).format(new Date(`${day}T12:00:00Z`));
}

/** The nearest Saturday from `day` (the day itself when it is a Saturday). */
export function nextSaturday(day: string): string {
  const wd = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = Sunday … 6 = Saturday
  return addDays(day, (6 - wd + 7) % 7);
}

/** How soon a requested day is: "today", "tomorrow" or null. */
export function urgencyOf(
  day: string | null | undefined,
  today: string,
): "today" | "tomorrow" | null {
  if (!day || !isDayKey(day)) return null;
  if (day === today) return "today";
  if (day === addDays(today, 1)) return "tomorrow";
  return null;
}
