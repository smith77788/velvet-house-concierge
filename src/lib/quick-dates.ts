// Date shortcuts for request forms: the usual answer is today, tomorrow or
// the coming weekend, so these are offered as one-tap chips. Days are counted
// in the calendar's time zone, like the booking form and availability.

import { addDays, nextSaturday, todayKey } from "@/lib/calendar";

/** Today, tomorrow and the coming Saturday (unless that is one of the two). */
export function quickDates(
  T: { today: string; tomorrow: string; saturday: string },
  today = todayKey(),
): { value: string; label: string }[] {
  const tomorrow = addDays(today, 1);
  const out = [
    { value: today, label: T.today },
    { value: tomorrow, label: T.tomorrow },
  ];
  const saturday = nextSaturday(today);
  if (saturday !== today && saturday !== tomorrow) out.push({ value: saturday, label: T.saturday });
  return out;
}
