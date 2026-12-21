// Is the concierge actually at work right now? The header used to say
// "На связи" with a live dot at 4 a.m. too: a guest who writes then and hears
// nothing until morning feels misled. Only the owner's working hours decide.

/** "10-23", "10:00 – 22:00", "18:00-04:00" → minutes of the day, or null. */
export function parseHours(hours: string): { from: number; to: number } | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*[-–—]\s*(\d{1,2})(?::(\d{2}))?$/.exec(hours.trim());
  if (!m) return null;
  const fromHour = Number(m[1]);
  const fromMinute = Number(m[2] ?? 0);
  const toHour = Number(m[3]);
  const toMinute = Number(m[4] ?? 0);
  if (fromHour > 23 || fromMinute > 59 || toHour > 24 || toMinute > 59) return null;
  if (toHour === 24 && toMinute !== 0) return null;
  const from = fromHour * 60 + fromMinute;
  const to = toHour * 60 + toMinute;
  if (from === to) return null;
  return { from, to };
}

export type ConciergeStatus = { open: true } | { open: false; opensAt: string };

const hhmm = (min: number) =>
  `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** Open or closed at `now` (hours read at UTC + tzOffset). Unknown hours count as open. */
export function conciergeStatus(
  hours: string,
  tzOffset: number,
  now = new Date(),
): ConciergeStatus {
  const h = parseHours(hours);
  if (!h) return { open: true };
  const local = new Date(now.getTime() + tzOffset * 3_600_000);
  const cur = local.getUTCHours() * 60 + local.getUTCMinutes();
  const open = h.from < h.to ? cur >= h.from && cur < h.to : cur >= h.from || cur < h.to;
  return open ? { open: true } : { open: false, opensAt: hhmm(h.from) };
}

const CLOSED: Record<string, (at: string) => string> = {
  ru: (at) => `Ответим с ${at}`,
  en: (at) => `Replies from ${at}`,
  ar: (at) => `نرد من ${at}`,
};

/** The header line: "На связи" while at work, "Ответим с 10:00" otherwise. */
export function conciergeStatusLabel(
  status: ConciergeStatus,
  locale: string,
  onlineLabel: string,
): string {
  return status.open ? onlineLabel : (CLOSED[locale] ?? CLOSED.en)(status.opensAt);
}
