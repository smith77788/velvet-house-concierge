// Parse the time an admin types when scheduling a channel post. Everything is
// read in the agency's time zone (Europe/Moscow, a fixed UTC+3 with no daylight
// saving since 2014), so a plain "19:00" means seven in the evening Moscow time.
// Returns the absolute instant (a UTC Date) or a short reason the owner can act
// on. Pure and self-contained so it can be unit-tested without a clock or a DB.

const MSK_OFFSET_MIN = 3 * 60;

/** Fields of the Moscow wall clock for an instant. */
function moscowParts(d: Date): { y: number; mo: number; da: number; h: number; mi: number } {
  const m = new Date(d.getTime() + MSK_OFFSET_MIN * 60_000);
  return {
    y: m.getUTCFullYear(),
    mo: m.getUTCMonth() + 1,
    da: m.getUTCDate(),
    h: m.getUTCHours(),
    mi: m.getUTCMinutes(),
  };
}

/** A Moscow wall-clock date/time back to the absolute instant (UTC Date). */
function fromMoscow(y: number, mo: number, da: number, h: number, mi: number): Date {
  return new Date(Date.UTC(y, mo - 1, da, h, mi) - MSK_OFFSET_MIN * 60_000);
}

function valid(h: number, mi: number): boolean {
  return h >= 0 && h <= 23 && mi >= 0 && mi <= 59;
}

export type ScheduleParse = { at: Date } | { error: string };

const FORMAT_HELP =
  "Не понял время. Напишите, например: «19:00», «завтра 19:00», «25.11 19:00» или «25.11.2026 19:00» (по Москве).";

/**
 * Parse `raw` into an absolute instant, relative to `now`. Accepts:
 *   HH:MM                       — today, or tomorrow if that time has passed
 *   сегодня/завтра HH:MM        — today / the next day
 *   DD.MM HH:MM                 — this year, or next year if already past
 *   DD.MM.YYYY HH:MM            — an explicit date (two- or four-digit year)
 * The result must be in the future and within a year.
 */
export function parseScheduleTime(raw: string, now = new Date()): ScheduleParse {
  const text = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (!text) return { error: FORMAT_HELP };
  const here = moscowParts(now);

  const timeOnly = /^(\d{1,2})[:.](\d{2})$/.exec(text);
  const rel = /^(сегодня|завтра)\s+(\d{1,2})[:.](\d{2})$/.exec(text);
  const dateTime = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?\s+(\d{1,2})[:.](\d{2})$/.exec(text);

  let at: Date | null = null;

  if (timeOnly) {
    const [, hh, mm] = timeOnly;
    const h = +hh;
    const mi = +mm;
    if (!valid(h, mi)) return { error: FORMAT_HELP };
    at = fromMoscow(here.y, here.mo, here.da, h, mi);
    if (at.getTime() <= now.getTime()) at = new Date(at.getTime() + 86_400_000);
  } else if (rel) {
    const [, when, hh, mm] = rel;
    const h = +hh;
    const mi = +mm;
    if (!valid(h, mi)) return { error: FORMAT_HELP };
    at = fromMoscow(here.y, here.mo, here.da, h, mi);
    if (when === "завтра") at = new Date(at.getTime() + 86_400_000);
  } else if (dateTime) {
    const [, dd, mo, yy, hh, mm] = dateTime;
    const day = +dd;
    const month = +mo;
    const h = +hh;
    const mi = +mm;
    if (month < 1 || month > 12 || day < 1 || day > 31 || !valid(h, mi))
      return { error: FORMAT_HELP };
    let year = yy ? +yy : here.y;
    if (yy && yy.length === 2) year += 2000;
    at = fromMoscow(year, month, day, h, mi);
    // A real calendar date (e.g. not 31 февраля): the round-trip must match.
    const back = moscowParts(at);
    if (back.da !== day || back.mo !== month) return { error: FORMAT_HELP };
    // A bare DD.MM already in the past rolls to next year.
    if (!yy && at.getTime() <= now.getTime())
      at = fromMoscow(year + 1, month, day, h, mi);
  } else {
    return { error: FORMAT_HELP };
  }

  if (at.getTime() <= now.getTime())
    return { error: "Это время уже прошло. Укажите время в будущем." };
  if (at.getTime() > now.getTime() + 366 * 86_400_000)
    return { error: "Слишком далеко. Запланируйте не больше чем на год вперёд." };
  return { at };
}

/** "25.11, 19:00" in Moscow time, for confirmations and lists. */
export function formatMoscow(d: Date): string {
  const p = moscowParts(d);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(p.da)}.${pad(p.mo)}.${p.y}, ${pad(p.h)}:${pad(p.mi)} МСК`;
}
