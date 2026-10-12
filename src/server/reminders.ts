import { dbAvailable, ensureSchema, sql, type DBLead } from "./db";
import {
  clientChatUrl,
  escapeHtml,
  guestLocale,
  leadKeyboard,
  notifyAdmins,
  notifyClient,
} from "./inquiry";
import { wantsStatusUpdates } from "./crm";
import { maybeSendWeeklyDigest } from "./digest";
import { addDays, CALENDAR_TZ, formatDay, todayKey } from "@/lib/calendar";

// Reminders so no request is forgotten:
//  - managers are nudged when a new request waits too long for an answer;
//  - the day before the date a guest asked for, the guest (when they wrote
//    from Telegram) and the managers get a short reminder.
// Each reminder is claimed in `lead_reminders` before it is sent, so it goes
// out once even with several app instances or a restart.

/** Minutes a new request may wait before managers are nudged (one nudge per step). */
export const NUDGE_STEPS = [15, 60] as const;
/** Guests are only messaged during the day (agency time). */
export const GUEST_HOURS = { from: 11, to: 21 } as const;
const TICK_MS = 5 * 60 * 1000;

let _ready: Promise<void> | null = null;

export function ensureReminderSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS lead_reminders (
        lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (lead_id, kind)
      )
    `;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

/** Hour of the day on the agency's calendar. */
export function agencyHour(now = new Date()): number {
  return Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: CALENDAR_TZ,
      hour: "numeric",
      hourCycle: "h23",
    }).format(now),
  );
}

export function guestHoursNow(now = new Date()): boolean {
  const h = agencyHour(now);
  return h >= GUEST_HOURS.from && h < GUEST_HOURS.to;
}

const who = (l: Pick<DBLead, "name" | "tg_username">) =>
  `${escapeHtml(l.name || "гость")}${l.tg_username ? ` (@${escapeHtml(l.tg_username)})` : ""}`;

export function nudgeText(
  l: Pick<DBLead, "name" | "tg_username" | "profile_name" | "city">,
  minutes: number,
): string {
  const wait = minutes >= 60 ? `${Math.round(minutes / 60)} ч` : `${minutes} мин`;
  return [
    `⏰ <b>Заявка ждёт ответа ${wait}</b>`,
    "",
    l.profile_name ? `Анкета: <b>${escapeHtml(l.profile_name)}</b>` : null,
    `Гость: ${who(l)}`,
    l.city ? `Город: ${escapeHtml(l.city)}` : null,
    "",
    "Возьмите её в работу, чтобы гость не ушёл к другим.",
  ]
    .filter((x) => x !== null)
    .join("\n");
}

export function eveAdminText(
  l: Pick<DBLead, "name" | "tg_username" | "profile_name" | "date">,
): string {
  return [
    `📅 <b>Завтра, ${formatDay(l.date ?? "", "ru", true)}</b>`,
    "",
    l.profile_name ? `Анкета: <b>${escapeHtml(l.profile_name)}</b>` : null,
    `Гость: ${who(l)}`,
    "",
    "Проверьте, что всё подтверждено с обеих сторон.",
  ]
    .filter((x) => x !== null)
    .join("\n");
}

export function eveGuestText(date: string, locale?: string | null): string {
  const lang = guestLocale(locale);
  if (lang === "ru")
    return `✦ Напоминаем: ваш запрос на завтра, ${formatDay(date, "ru", true)}.\nЕсли нужно что-то уточнить или изменить, просто напишите консьержу.`;
  if (lang === "ar")
    return `✦ تذكير: طلبك ليوم غد، ${formatDay(date, "ar", true)}.\nإذا احتجت إلى توضيح أو تغيير أي شيء، راسل الكونسيرج فحسب.`;
  return `✦ A reminder: your request is for tomorrow, ${formatDay(date, "en", true)}.\nIf anything needs to change, just message the concierge.`;
}

/** Claim a reminder; true only for the caller that inserted it first. */
async function claim(leadId: string, kind: string): Promise<boolean> {
  const rows = await sql()`
    INSERT INTO lead_reminders (lead_id, kind) VALUES (${leadId}, ${kind})
    ON CONFLICT DO NOTHING RETURNING lead_id`;
  return rows.length > 0;
}

const keyboard = (l: DBLead) => leadKeyboard(l.id, l.status, clientChatUrl(l));

/** One pass: send every reminder that is due. Returns how many went out. */
export async function runReminders(now = new Date()): Promise<number> {
  if (!dbAvailable()) return 0;
  await ensureReminderSchema();
  const s = sql();
  let sent = 0;

  for (const minutes of NUDGE_STEPS) {
    const kind = `nudge${minutes}`;
    // Only fresh requests: an old backlog after downtime is not re-announced.
    const due = await s<DBLead[]>`
      SELECT l.* FROM leads l
      WHERE l.status = 'new'
        AND l.created_at <= ${now}::timestamptz - make_interval(mins => ${minutes}::int)
        AND l.created_at > ${now}::timestamptz - make_interval(mins => ${minutes * 3}::int)
        AND NOT EXISTS (SELECT 1 FROM lead_reminders r WHERE r.lead_id = l.id AND r.kind = ${kind})
      ORDER BY l.created_at LIMIT 50`;
    for (const l of due) {
      if (!(await claim(l.id, kind))) continue;
      if ((await notifyAdmins(nudgeText(l, minutes), keyboard(l))) > 0) sent++;
    }
  }

  // The eve reminder goes out during guest hours on the day before the date.
  if (guestHoursNow(now)) {
    const tomorrow = addDays(todayKey(now), 1);
    const due = await s<DBLead[]>`
      SELECT l.* FROM leads l
      WHERE l.status = 'in_progress' AND l.date = ${tomorrow}
        AND NOT EXISTS (SELECT 1 FROM lead_reminders r WHERE r.lead_id = l.id AND r.kind = 'eve')
      LIMIT 100`;
    for (const l of due) {
      if (!(await claim(l.id, "eve"))) continue;
      await notifyAdmins(eveAdminText(l), keyboard(l));
      // Respect the guest's "tell me how my requests are going" choice (My profile).
      if (l.tg_user_id && (await wantsStatusUpdates(Number(l.tg_user_id))))
        await notifyClient(Number(l.tg_user_id), eveGuestText(tomorrow, l.locale));
      sent++;
    }
  }
  return sent;
}

let timer: ReturnType<typeof setInterval> | undefined;

/** Check for due reminders every few minutes. Idempotent; no-op without a DB. */
export function startReminders(): void {
  if (timer || !dbAvailable()) return;
  const tick = () => {
    void runReminders().catch((e) => console.error("[reminders] pass failed:", e));
    // Monday-morning summary for the owner (sent once per week).
    void maybeSendWeeklyDigest(new Date(), agencyHour()).catch((e) =>
      console.error("[digest] weekly summary failed:", e),
    );
  };
  timer = setInterval(tick, TICK_MS);
  timer.unref?.();
  setTimeout(tick, 30_000).unref?.();
}
