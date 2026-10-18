// Local time in a city. City timezones are stored as fixed offsets ("GMT+3",
// "UTC+5:30") or, for cities the owner adds, possibly an IANA name
// ("Asia/Dubai"). An international guest plans an evening in another city's
// clock, so pages show "now 21:04 there, 1 h ahead of you".

/** Offset from UTC in minutes for "GMT+3" / "UTC-04:30" / "+4"; null if not an offset. */
export function parseUtcOffset(tz: string): number | null {
  const m = /^\s*(?:GMT|UTC)?\s*([+-−])\s*(\d{1,2})(?::?(\d{2}))?\s*$/i.exec(tz);
  if (!m) return /^\s*(?:GMT|UTC)\s*$/i.test(tz) ? 0 : null;
  const hours = Number(m[2]);
  const minutes = Number(m[3] ?? 0);
  if (hours > 14 || minutes > 59) return null;
  const sign = m[1] === "+" ? 1 : -1;
  return sign * (hours * 60 + minutes);
}

/** Offset in minutes of an IANA zone at `now`, or null when the zone is unknown. */
function ianaOffset(tz: string, now: Date): number | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(now);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
    const base = Math.floor(now.getTime() / 60000) * 60000;
    return Math.round((asUtc - base) / 60000);
  } catch {
    return null;
  }
}

/** Offset of a city's timezone in minutes at `now`, or null if it cannot be read. */
export function cityOffsetMinutes(tz: string, now: Date = new Date()): number | null {
  return parseUtcOffset(tz) ?? (tz.includes("/") ? ianaOffset(tz, now) : null);
}

export type CityClock = {
  /** "21:04" in the city. */
  time: string;
  /** Hour of day in the city, 0–23. */
  hour: number;
  /** City time minus the viewer's time, in minutes (positive: the city is ahead). */
  diffMinutes: number;
};

/**
 * The city's wall clock and its difference from the viewer. `viewerOffset` is
 * minutes east of UTC (the opposite sign of Date#getTimezoneOffset).
 */
export function cityClock(
  tz: string,
  now: Date = new Date(),
  viewerOffset: number = -now.getTimezoneOffset(),
): CityClock | null {
  const offset = cityOffsetMinutes(tz, now);
  if (offset === null) return null;
  const local = new Date(now.getTime() + offset * 60000);
  const hour = local.getUTCHours();
  const time = `${String(hour).padStart(2, "0")}:${String(local.getUTCMinutes()).padStart(2, "0")}`;
  return { time, hour, diffMinutes: offset - viewerOffset };
}

function hoursText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}:${String(m).padStart(2, "0")}` : String(h);
}

/** "на 2 ч впереди вас" / "2 h ahead of you" / "same time as you". */
export function clockDiffLabel(diffMinutes: number, locale: string): string {
  const abs = hoursText(Math.abs(diffMinutes));
  if (locale === "ru") {
    if (diffMinutes === 0) return "как у вас";
    return diffMinutes > 0 ? `на ${abs} ч впереди вас` : `на ${abs} ч позади вас`;
  }
  if (locale === "ar") {
    if (diffMinutes === 0) return "نفس توقيتك";
    return diffMinutes > 0 ? `متقدّم عنك بـ ${abs} س` : `متأخر عنك بـ ${abs} س`;
  }
  if (diffMinutes === 0) return "same time as you";
  return diffMinutes > 0 ? `${abs} h ahead of you` : `${abs} h behind you`;
}
