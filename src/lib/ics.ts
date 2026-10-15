// "Add to calendar" for a planned meeting. Calendars are often shared (family,
// assistant, work account) and show up on lock screens, so the event is
// discreet by design: a neutral title and the city only, no names, no brand.

import { addDays, isDayKey } from "./calendar";

export type CalendarEvent = { uid: string; day: string; title: string; location?: string };

/** RFC 5545 text escaping. */
const esc = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, "\\n");

const stamp = (now: Date) =>
  now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

/** An all-day event with a reminder the evening before, or null for a non-day value. */
export function buildIcs(event: CalendarEvent, now: Date = new Date()): string | null {
  if (!isDayKey(event.day)) return null;
  const d = (day: string) => day.replace(/-/g, "");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//concierge//request//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${esc(event.uid)}`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART;VALUE=DATE:${d(event.day)}`,
    `DTEND;VALUE=DATE:${d(addDays(event.day, 1))}`,
    `SUMMARY:${esc(event.title)}`,
    ...(event.location ? [`LOCATION:${esc(event.location)}`] : []),
    "CLASS:PRIVATE",
    "TRANSP:TRANSPARENT",
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${esc(event.title)}`,
    "TRIGGER:-PT6H",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return `${lines.join("\r\n")}\r\n`;
}

/** Google Calendar template link for the same event (used inside Telegram, where files do not download). */
export function googleCalendarUrl(event: CalendarEvent): string | null {
  if (!isDayKey(event.day)) return null;
  const d = (day: string) => day.replace(/-/g, "");
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: event.title,
    dates: `${d(event.day)}/${d(addDays(event.day, 1))}`,
    ...(event.location ? { location: event.location } : {}),
  });
  return `https://calendar.google.com/calendar/render?${params}`;
}
