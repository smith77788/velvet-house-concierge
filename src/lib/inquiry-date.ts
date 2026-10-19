import { addDays, isDayKey } from "./calendar";

// The meeting date of a request, checked the same way in the form and on the
// server. Days are on the agency's calendar (todayKey); the server allows one
// day of slack so a guest who sends the form just after midnight in Moscow is
// not refused for "today" they picked a minute earlier.

/** How far ahead a request may be dated: further out is almost always a typo (2052). */
export const INQUIRY_MAX_DAYS_AHEAD = 730;

export type InquiryDateProblem = "past" | "far";

export function inquiryDateProblem(
  date: string | null | undefined,
  today: string,
  slackDays = 0,
): InquiryDateProblem | null {
  // Free text ("на выходных") from older clients and the bot stays as written.
  if (!date || !isDayKey(date)) return null;
  if (date < addDays(today, -slackDays)) return "past";
  if (date > addDays(today, INQUIRY_MAX_DAYS_AHEAD)) return "far";
  return null;
}
