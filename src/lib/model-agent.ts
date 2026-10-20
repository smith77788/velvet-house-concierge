import { DURATIONS, DURATION_LABEL } from "./durations";

// «Агент модели»: the model tells the bot once when she works, and the bot
// answers requests for her. A request outside her rules gets an instant "no"
// with the reason, so the manager offers someone else at once; a request that
// fits is put to her as one question with two buttons, or confirmed for her
// when she asked the agent to. Nothing here talks to the guest.
//
// This file is the pure part: the rules and the decision.

export type Duration = (typeof DURATIONS)[number];

export type AgentRules = {
  enabled: boolean;
  /** Working weekdays, 0 = Monday … 6 = Sunday. */
  days: number[];
  /** Kinds of meeting she takes. */
  durations: Duration[];
  /** No requests until this day (inclusive), YYYY-MM-DD. */
  pausedUntil: string | null;
  /** Confirm requests that fit the rules without asking her. */
  autoConfirm: boolean;
};

export const DEFAULT_RULES: AgentRules = {
  enabled: true,
  days: [0, 1, 2, 3, 4, 5, 6],
  durations: [...DURATIONS],
  pausedUntil: null,
  autoConfirm: false,
};

export const WEEKDAYS_RU = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"] as const;

/** Rules as stored (a JSON column), repaired: unknown values dropped, defaults filled. */
export function normalizeRules(raw: unknown): AgentRules {
  const r = raw && typeof raw === "object" ? (raw as Partial<AgentRules>) : {};
  const days = Array.isArray(r.days)
    ? [...new Set(r.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))]
    : DEFAULT_RULES.days;
  const durations = Array.isArray(r.durations)
    ? DURATIONS.filter((d) => (r.durations as unknown[]).includes(d))
    : DEFAULT_RULES.durations;
  const pausedUntil =
    typeof r.pausedUntil === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.pausedUntil)
      ? r.pausedUntil
      : null;
  return {
    enabled: typeof r.enabled === "boolean" ? r.enabled : DEFAULT_RULES.enabled,
    days: days.sort((a, b) => a - b),
    durations,
    pausedUntil,
    autoConfirm: r.autoConfirm === true,
  };
}

/** Monday-first weekday of a YYYY-MM-DD day. */
export function weekdayOf(day: string): number {
  const d = new Date(`${day}T12:00:00Z`).getUTCDay();
  return (d + 6) % 7;
}

/** The stored duration label ("3 часа") back to its key, or null for free text. */
export function durationKey(stored: string | null | undefined): Duration | null {
  const s = (stored ?? "").trim();
  if (!s) return null;
  const hit = DURATIONS.find(
    (k) => k === s || Object.values(DURATION_LABEL[k]).some((l) => l === s),
  );
  return hit ?? null;
}

export type AgentRequest = {
  /** YYYY-MM-DD, when the guest gave a date. */
  day: string | null;
  duration: string | null;
  /** Days the model marked busy in her calendar. */
  busyDays: ReadonlySet<string>;
};

export type AgentDecision =
  { kind: "off" } | { kind: "decline"; reason: string } | { kind: "confirm" } | { kind: "ask" };

/** What the agent does with one request, and why. Reasons are for the managers (Russian). */
export function decide(rules: AgentRules, req: AgentRequest): AgentDecision {
  if (!rules.enabled) return { kind: "off" };
  const day = req.day && /^\d{4}-\d{2}-\d{2}$/.test(req.day) ? req.day : null;
  if (day && rules.pausedUntil && day <= rules.pausedUntil)
    return { kind: "decline", reason: `не принимает запросы до ${ruDay(rules.pausedUntil)}` };
  if (day && req.busyDays.has(day))
    return { kind: "decline", reason: `${ruDay(day)} отмечен занятым в её календаре` };
  if (day && !rules.days.includes(weekdayOf(day)))
    return {
      kind: "decline",
      reason: `не работает по ${WEEKDAYS_FULL[weekdayOf(day)]} (её дни: ${daysLine(rules.days)})`,
    };
  const dur = durationKey(req.duration);
  if (dur && !rules.durations.includes(dur))
    return {
      kind: "decline",
      reason: `не берёт «${DURATION_LABEL[dur].ru}» (берёт: ${durationsLine(rules.durations)})`,
    };
  // Without a date there is nothing to check against: she decides herself.
  if (rules.autoConfirm && day) return { kind: "confirm" };
  return { kind: "ask" };
}

const WEEKDAYS_FULL = [
  "понедельникам",
  "вторникам",
  "средам",
  "четвергам",
  "пятницам",
  "субботам",
  "воскресеньям",
];

export function daysLine(days: readonly number[]): string {
  if (days.length === 7) return "каждый день";
  if (!days.length) return "ни одного";
  return days.map((d) => WEEKDAYS_RU[d]).join(", ");
}

export function durationsLine(durations: readonly Duration[]): string {
  if (durations.length === DURATIONS.length) return "любые";
  if (!durations.length) return "никакие";
  return durations.map((d) => DURATION_LABEL[d].ru).join(", ");
}

const MONTHS = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];

/** "24 октября" from YYYY-MM-DD. */
export function ruDay(day: string): string {
  const [, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS[m - 1] ?? ""}`.trim();
}
