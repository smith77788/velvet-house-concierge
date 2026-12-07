import { dbAvailable, ensureSchema, getSettings, sql, type DBLead } from "./db";
import { autoMessageEnabled, autoTextOverride, fillAuto, refreshAutoTexts } from "./auto-messages";
import {
  clientChatUrl,
  escapeHtml,
  guestLocale,
  leadKeyboard,
  notifyAdmins,
  notifyClient,
} from "./inquiry";
import { ensureCrmSchema, wantsStatusUpdates } from "./crm";
import { leadGuestBlockedAt } from "./guest-reach";
import { ensureBotReachability, primaryBotId } from "./bot-reachability";
import { outreachBlocked } from "./outreach-guard";
import { maybeSendCalendarCheck, maybeSendFadingModels, maybeSendWeeklyDigest } from "./digest";
import { webAppUrl } from "./webapp-url";
import { addDays, CALENDAR_TZ, formatDay, isDayKey, todayKey } from "@/lib/calendar";
import { FRESH_DAYS } from "@/lib/freshness";
import { withDistributedJobLock } from "./distributed-job-lock";
import { noteJob } from "./job-health";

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
    // Reminders look at the guest's card («заблокировал бота»).
    await ensureCrmSchema();
    await ensureBotReachability();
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

/** The default Russian eve reminder; {дата} becomes «пт, 6 ноября». */
export const EVE_TEXT_RU =
  "✦ Напоминаем: ваш запрос на завтра, {дата}.\nЕсли планы изменились, перенесите или отмените его кнопкой ниже, а уточнить детали можно у консьержа.";

export function eveGuestText(date: string, locale?: string | null): string {
  const lang = guestLocale(locale);
  if (lang === "ru")
    return fillAuto(autoTextOverride("eve", lang) ?? EVE_TEXT_RU, {
      дата: formatDay(date, "ru", true),
    });
  if (lang === "ar")
    return `✦ تذكير: طلبك ليوم غد، ${formatDay(date, "ar", true)}.\nإذا تغيّرت خططك، غيّر الموعد أو ألغِ الطلب بالزر أدناه، ولأي توضيح راسل الكونسيرج.`;
  return `✦ A reminder: your request is for tomorrow, ${formatDay(date, "en", true)}.\nIf your plans changed, move or cancel it with the button below; for any details, message the concierge.`;
}

/**
 * Under the eve reminder: the moment plans change is the day before, so the
 * guest moves or cancels the request in one tap (My requests in the app)
 * instead of going quiet. No button without the app's address.
 */
export function eveGuestKeyboard(base: string, locale?: string | null) {
  if (!base) return undefined;
  const lang = guestLocale(locale);
  const text =
    lang === "ru"
      ? "Перенести или отменить"
      : lang === "ar"
        ? "تغيير الموعد أو الإلغاء"
        : "Change date or cancel";
  return { inline_keyboard: [[{ text, web_app: { url: `${base}/me` } }]] };
}

/**
 * A request for today or tomorrow that nobody took after the regular nudges
 * is about to be lost for good: one louder reminder to the managers.
 */
export function soonText(
  l: Pick<DBLead, "name" | "tg_username" | "profile_name" | "city" | "date">,
  today: string,
): string {
  const when = l.date === today ? "сегодня" : "завтра";
  return [
    `🔥 <b>Заявка на ${when} всё ещё не взята</b>`,
    "",
    `Дата: ${formatDay(l.date ?? "", "ru", true)}`,
    l.profile_name ? `Анкета: <b>${escapeHtml(l.profile_name)}</b>` : null,
    `Гость: ${who(l)}`,
    l.city ? `Город: ${escapeHtml(l.city)}` : null,
    "",
    "Времени мало: ответьте гостю сейчас или предложите другую анкету.",
  ]
    .filter((x) => x !== null)
    .join("\n");
}

/** Managers get the today/tomorrow alarm only while someone is likely awake. */
export const SOON_HOURS = { from: 9, to: 23 } as const;
/** Minutes after the request before the today/tomorrow alarm (after the last nudge). */
export const SOON_AFTER_MINUTES = 90;

/** Minutes a new request may stay unanswered before the guest hears from us. */
export const GUEST_WAIT_MINUTES = 30;

/**
 * "We haven't forgotten you": a guest left waiting 30 minutes otherwise
 * assumes nobody is there and writes to someone else. Honest about the hours,
 * never promises a time.
 */
export const WAIT_TEXT_RU =
  "✦ Ваша заявка у консьержа, мы не забыли о вас. Менеджер сейчас уточняет детали и напишет лично. Повторно отправлять ничего не нужно.";
/** Outside working hours; "[ (мы на связи {часы})]" drops out when no hours are set. */
export const WAIT_NIGHT_TEXT_RU =
  "✦ Ваша заявка сохранена. Сейчас нерабочее время[ (мы на связи {часы})], менеджер напишет вам лично, как только начнёт работу. Повторно отправлять ничего не нужно.";

export function waitText(
  locale: string | null | undefined,
  hours: string,
  daytime: boolean,
): string {
  const lang = guestLocale(locale);
  const h = hours.trim() ? escapeHtml(hours.trim()) : "";
  if (lang === "ru")
    return daytime
      ? (autoTextOverride("wait", lang) ?? WAIT_TEXT_RU)
      : fillAuto(autoTextOverride("wait_night", lang) ?? WAIT_NIGHT_TEXT_RU, { часы: h });
  if (lang === "ar")
    return daytime
      ? "✦ طلبك لدى الكونسيرج ولم ننسك. يتحقق المدير الآن من التفاصيل وسيكتب إليك شخصياً. لا حاجة لإرسال أي شيء مجدداً."
      : `✦ تم حفظ طلبك. نحن الآن خارج ساعات العمل${h ? ` (نعمل ${h})` : ""}، وسيكتب إليك المدير شخصياً فور بدء العمل. لا حاجة لإرسال أي شيء مجدداً.`;
  return daytime
    ? "✦ Your request is with the concierge and we have not forgotten you. A manager is checking the details and will write to you personally. No need to send anything again."
    : `✦ Your request is saved. It is outside working hours now${h ? ` (we are available ${h})` : ""}; a manager will write to you personally as soon as they start. No need to send anything again.`;
}

/**
 * A request left "in progress" after its date never gets an outcome: the
 * guest is not invited to review, no loyalty point is counted, no "book
 * again" follows and the loss report stays blind. The day after the date
 * (or, without a usable date, some days after it was taken) the managers
 * are asked once how it ended, with the two closing buttons under it.
 */
export const OUTCOME_HOURS = { from: 11, to: 21 } as const;
/** Dated requests are asked about up to this many days after the date. */
export const OUTCOME_LOOKBACK_DAYS = 14;
/** Requests without a calendar date: asked this many days after they were created. */
export const OUTCOME_UNDATED_DAYS = 5;

/** Days after the first question before the second and last one. */
export const OUTCOME_REPEAT_DAYS = 2;

export function outcomeText(
  l: Pick<DBLead, "name" | "tg_username" | "profile_name" | "city" | "date">,
  today: string,
  repeat = false,
): string {
  const dated = !!l.date && isDayKey(l.date);
  const when = !dated
    ? l.date
      ? escapeHtml(l.date)
      : null
    : `${formatDay(l.date!, "ru", true)}${l.date === addDays(today, -1) ? " (вчера)" : ""}`;
  return [
    repeat
      ? "❓ <b>Итог заявки так и не отмечен</b> (последнее напоминание)"
      : "❓ <b>Чем закончилась заявка?</b>",
    "",
    when ? `Дата: ${when}` : null,
    l.profile_name ? `Анкета: <b>${escapeHtml(l.profile_name)}</b>` : null,
    `Гость: ${who(l)}`,
    l.city ? `Город: ${escapeHtml(l.city)}` : null,
    "",
    "Заявка всё ещё «в работе». Отметьте итог одной кнопкой: после «Состоялась» гость получит " +
      "приглашение оставить отзыв и бонус, «Не договорились» попадёт в отчёт о потерях.",
  ]
    .filter((x) => x !== null)
    .join("\n");
}

/** Days after the meeting (or the request) before a guest is invited to book again. */
export const REBOOK_AFTER_DAYS = 14;

export const REBOOK_TEXT_RU =
  "✦ Надеемся, всё прошло прекрасно.\nЕсли захотите повторить, нажмите кнопку ниже: ваши контакты уже заполнены, консьерж ответит лично.";

/** "Would you like to repeat?" — one discreet message, never naming what happened. */
export function rebookText(profileName: string | null, locale?: string | null): string {
  const lang = guestLocale(locale);
  const name = profileName ? escapeHtml(profileName) : null;
  if (lang === "ru") {
    const custom = autoTextOverride("rebook", lang);
    if (custom) return fillAuto(custom, { анкета: name });
    return name
      ? `✦ Надеемся, вечер с ${name} оставил приятные впечатления.\nЕсли захотите повторить, нажмите кнопку ниже: ваши контакты уже заполнены, консьерж ответит лично.`
      : REBOOK_TEXT_RU;
  }
  if (lang === "ar")
    return name
      ? `✦ نأمل أن تكون أمسيتك مع ${name} قد تركت انطباعاً جميلاً.\nإذا رغبت في التكرار فاضغط الزر أدناه: بيانات التواصل معبأة مسبقاً وسيرد الكونسيرج شخصياً.`
      : "✦ نأمل أن كل شيء كان رائعاً.\nإذا رغبت في التكرار فاضغط الزر أدناه: بيانات التواصل معبأة مسبقاً وسيرد الكونسيرج شخصياً.";
  return name
    ? `✦ We hope your evening with ${name} was a pleasure.\nTo book again, tap the button below: your contact details are already filled in and the concierge replies personally.`
    : "✦ We hope everything went beautifully.\nTo book again, tap the button below: your contact details are already filled in and the concierge replies personally.";
}

export function rebookKeyboard(
  base: string,
  profile: { id: string; name: string } | null,
  locale?: string | null,
) {
  const lang = guestLocale(locale);
  const again = lang === "ru" ? "Повторить" : lang === "ar" ? "احجز مجدداً" : "Book again";
  const browse = lang === "ru" ? "Новые анкеты" : lang === "ar" ? "ملفات جديدة" : "New profiles";
  const rows = [
    profile
      ? [
          {
            text: `${again} · ${profile.name}`.slice(0, 64),
            web_app: { url: `${base}/book/${profile.id}` },
          },
        ]
      : [{ text: again, web_app: { url: `${base}/contact` } }],
    [{ text: browse, web_app: { url: `${base}/profiles` } }],
  ];
  return { inline_keyboard: rows };
}

/** Claim a reminder; true only for the caller that inserted it first. */
async function claim(leadId: string, kind: string, at = new Date()): Promise<boolean> {
  const rows = await sql()`
    INSERT INTO lead_reminders (lead_id, kind, sent_at) VALUES (${leadId}, ${kind}, ${at})
    ON CONFLICT DO NOTHING RETURNING lead_id`;
  return rows.length > 0;
}

const keyboard = async (l: DBLead) =>
  leadKeyboard(l.id, l.status, clientChatUrl(l), false, !!(await leadGuestBlockedAt(l.id)));

/**
 * The guest behind the request blocked the bot (or deleted the account). Used
 * as `NOT ${guestBlocked(s)}` in the queries below: nobody is nudged or
 * escalated about a request whose guest cannot get the answer, and the guest
 * is not written to.
 */
const guestBlocked = (s: ReturnType<typeof sql>) => s`EXISTS (
  SELECT 1 FROM clients gc JOIN bot_chat_reachability br ON br.tg_user_id = gc.tg_user_id
  WHERE (gc.id = l.client_id OR (l.tg_user_id IS NOT NULL AND gc.tg_user_id = l.tg_user_id))
    AND br.bot_id = ${primaryBotId()} AND br.state = 'blocked')`;

/** Only guests marked within this window get the one-time notice (no backlog after a deploy). */
export const BLOCKED_NOTICE_HOURS = 48;

/**
 * Instead of «Заявка ждёт ответа» and the SLA alarms: one notice per open
 * request that its guest blocked the bot, with the request buttons (close it
 * or write from a personal account).
 */
export function blockedNoticeText(
  l: Pick<DBLead, "name" | "tg_username" | "profile_name" | "city">,
): string {
  return [
    "🚫 <b>Гость заблокировал бота</b>",
    "",
    l.profile_name ? `Анкета: <b>${escapeHtml(l.profile_name)}</b>` : null,
    `Гость: ${who(l)}`,
    l.city ? `Город: ${escapeHtml(l.city)}` : null,
    "",
    "Сообщения от бота до него не дойдут, поэтому напоминания и эскалации по этой заявке " +
      "остановлены. Закройте заявку или напишите гостю лично, если есть контакт. " +
      "Когда гость снова напишет боту, пометка снимется сама.",
  ]
    .filter((x) => x !== null)
    .join("\n");
}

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
      WHERE l.status = 'new' AND NOT ${guestBlocked(s)}
        AND l.created_at <= ${now}::timestamptz - make_interval(mins => ${minutes}::int)
        AND l.created_at > ${now}::timestamptz - make_interval(mins => ${minutes * 3}::int)
        AND NOT EXISTS (SELECT 1 FROM lead_reminders r WHERE r.lead_id = l.id AND r.kind = ${kind})
      ORDER BY l.created_at LIMIT 50`;
    for (const l of due) {
      if (!(await claim(l.id, kind))) continue;
      if ((await notifyAdmins(nudgeText(l, minutes), await keyboard(l))) > 0) sent++;
    }
  }

  // The guest blocked the bot: one notice per open request instead of the
  // reminder chain above and the SLA alarms (crm-automation.ts).
  {
    const due = await s<(DBLead & { blocked_at: Date })[]>`
      SELECT l.*, gc.bot_blocked_at AS blocked_at FROM leads l
      JOIN LATERAL (
        SELECT br.blocked_at AS bot_blocked_at FROM clients c
        JOIN bot_chat_reachability br ON br.tg_user_id = c.tg_user_id
        WHERE (c.id = l.client_id OR (l.tg_user_id IS NOT NULL AND c.tg_user_id = l.tg_user_id))
          AND br.bot_id = ${primaryBotId()} AND br.state = 'blocked'
        LIMIT 1
      ) gc ON TRUE
      WHERE l.status IN ('new', 'in_progress')
        AND gc.bot_blocked_at > ${now}::timestamptz - make_interval(hours => ${BLOCKED_NOTICE_HOURS}::int)
        AND l.created_at > ${now}::timestamptz - interval '30 days'
        AND NOT EXISTS (SELECT 1 FROM lead_reminders r WHERE r.lead_id = l.id AND r.kind = 'blocked')
      ORDER BY l.created_at LIMIT 50`;
    for (const l of due) {
      if (!(await claim(l.id, "blocked"))) continue;
      const kb = leadKeyboard(l.id, l.status, clientChatUrl(l), false, true);
      if ((await notifyAdmins(blockedNoticeText(l), kb)) > 0) sent++;
    }
  }

  // Untaken requests for today or tomorrow: one last, louder reminder.
  {
    const h = agencyHour(now);
    if (h >= SOON_HOURS.from && h < SOON_HOURS.to) {
      const today = todayKey(now);
      const due = await s<DBLead[]>`
        SELECT l.* FROM leads l
        WHERE l.status = 'new' AND l.date IN (${today}, ${addDays(today, 1)})
          AND NOT ${guestBlocked(s)}
          AND l.created_at <= ${now}::timestamptz - make_interval(mins => ${SOON_AFTER_MINUTES}::int)
          AND l.created_at > ${now}::timestamptz - interval '3 days'
          AND NOT EXISTS (SELECT 1 FROM lead_reminders r WHERE r.lead_id = l.id AND r.kind = 'soon')
        ORDER BY l.date, l.created_at LIMIT 50`;
      for (const l of due) {
        if (!(await claim(l.id, "soon"))) continue;
        if ((await notifyAdmins(soonText(l, today), await keyboard(l))) > 0) sent++;
      }
    }
  }

  // A guest still waiting after 30 minutes is told the request is not lost.
  {
    const waiting = await s<DBLead[]>`
      SELECT l.* FROM leads l
      WHERE l.status = 'new' AND l.tg_user_id IS NOT NULL AND NOT ${guestBlocked(s)}
        AND l.created_at <= ${now}::timestamptz - make_interval(mins => ${GUEST_WAIT_MINUTES}::int)
        AND l.created_at > ${now}::timestamptz - make_interval(mins => ${GUEST_WAIT_MINUTES * 3}::int)
        AND NOT EXISTS (SELECT 1 FROM lead_reminders r WHERE r.lead_id = l.id AND r.kind = 'wait')
      ORDER BY l.created_at LIMIT 50`;
    if (waiting.length && (await autoMessageEnabled("wait_notice"))) {
      await refreshAutoTexts();
      const hours = (await getSettings().catch(() => ({}) as Record<string, string>)).hours ?? "";
      const daytime = guestHoursNow(now);
      for (const l of waiting) {
        if (!(await wantsStatusUpdates(Number(l.tg_user_id)))) continue;
        if (!(await claim(l.id, "wait"))) continue;
        if (await notifyClient(Number(l.tg_user_id), waitText(l.locale, hours, daytime))) sent++;
      }
    }
  }

  // A guest who went quiet after a manager's answer: one short follow-up with
  // the usual one-tap answers, during guest hours. Without it a quoted request
  // simply fades away and nobody ever asks the guest where they stand.
  if (guestHoursNow(now) && (await autoMessageEnabled("silent_notice"))) {
    const { silentGuests } = await import("./silent-guest");
    const { silentNudge } = await import("@/bot/silent-guest");
    const quiet = await silentGuests();
    for (const g of quiet) {
      const chat = Number(g.tgUserId);
      if (!(await wantsStatusUpdates(chat))) continue;
      if (await outreachBlocked(chat, "requested")) continue;
      if (!(await claim(g.leadId, "silent"))) continue;
      const nudge = silentNudge(g);
      if (await notifyClient(chat, nudge.text, nudge.keyboard)) sent++;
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
      const blocked = !!(await leadGuestBlockedAt(l.id));
      await notifyAdmins(
        eveAdminText(l) +
          (blocked ? "\n\n🚫 Гость заблокировал бота: напоминание ему не отправлено." : ""),
        leadKeyboard(l.id, l.status, clientChatUrl(l), false, blocked),
      );
      // Respect the guest's "tell me how my requests are going" choice (My
      // profile) and the owner's switch in «Автосообщения».
      if (
        l.tg_user_id &&
        !blocked &&
        (await autoMessageEnabled("eve_reminder")) &&
        (await wantsStatusUpdates(Number(l.tg_user_id)))
      ) {
        await refreshAutoTexts();
        await notifyClient(
          Number(l.tg_user_id),
          eveGuestText(tomorrow, l.locale),
          eveGuestKeyboard(webAppUrl(), l.locale),
        );
      }
      sent++;
    }
  }

  // "How did it end?" for requests still in progress after their date.
  {
    const h = agencyHour(now);
    if (h >= OUTCOME_HOURS.from && h < OUTCOME_HOURS.to) {
      const today = todayKey(now);
      const due = await s<DBLead[]>`
        SELECT l.* FROM leads l
        WHERE l.status = 'in_progress'
          AND (
            -- ISO day keys compare as text, so a malformed date never throws.
            (l.date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
              AND l.date BETWEEN ${addDays(today, -OUTCOME_LOOKBACK_DAYS)} AND ${addDays(today, -1)})
            OR (COALESCE(l.date, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
              AND l.created_at <= ${now}::timestamptz - make_interval(days => ${OUTCOME_UNDATED_DAYS}::int)
              AND l.created_at > ${now}::timestamptz - make_interval(days => ${OUTCOME_UNDATED_DAYS + OUTCOME_LOOKBACK_DAYS}::int))
          )
          AND NOT EXISTS (SELECT 1 FROM lead_reminders r WHERE r.lead_id = l.id AND r.kind = 'outcome')
        ORDER BY l.created_at LIMIT 50`;
      for (const l of due) {
        if (!(await claim(l.id, "outcome", now))) continue;
        if ((await notifyAdmins(outcomeText(l, today), await keyboard(l))) > 0) sent++;
      }
      // Still unmarked two days later: one last question, then the request
      // waits in the admin "Today" queue (Заявки без итога).
      const again = await s<DBLead[]>`
        SELECT l.* FROM leads l
        JOIN lead_reminders r ON r.lead_id = l.id AND r.kind = 'outcome'
        WHERE l.status = 'in_progress'
          AND r.sent_at <= ${now}::timestamptz - make_interval(days => ${OUTCOME_REPEAT_DAYS}::int)
          AND NOT EXISTS (SELECT 1 FROM lead_reminders x WHERE x.lead_id = l.id AND x.kind = 'outcome2')
        ORDER BY l.created_at LIMIT 50`;
      for (const l of again) {
        if (!(await claim(l.id, "outcome2", now))) continue;
        if ((await notifyAdmins(outcomeText(l, today, true), await keyboard(l))) > 0) sent++;
      }
    }
  }

  // Repeat orders: two weeks after a completed request, one invitation to book
  // again — only for guests who keep status messages on, never twice in a
  // month, and not when they have already written again.
  const base = webAppUrl();
  if (guestHoursNow(now) && base) {
    const today = todayKey(now);
    const due = await s<(DBLead & { live_profile: string | null })[]>`
      SELECT l.*, p.id AS live_profile FROM leads l
      LEFT JOIN profiles p ON p.id = l.profile_id AND p.status = 'published'
        AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
        AND p.updated_at <= now()
      WHERE l.status = 'closed' AND l.tg_user_id IS NOT NULL AND NOT ${guestBlocked(s)}
        AND COALESCE(l.outcome, 'done') = 'done'
        -- The date is free text: "2026-02-30" passes a plain digit pattern and
        -- would make ::date throw, stopping every later pass. Build it from
        -- the first of the month plus the day instead, which never throws.
        AND (CASE WHEN l.date ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
              THEN (substr(l.date, 1, 8) || '01')::date + (substr(l.date, 9, 2)::int - 1)
              ELSE l.created_at::date END)
          BETWEEN ${addDays(today, -REBOOK_AFTER_DAYS - 7)}::date AND ${addDays(today, -REBOOK_AFTER_DAYS)}::date
        AND NOT EXISTS (
          SELECT 1 FROM leads n WHERE n.tg_user_id = l.tg_user_id AND n.created_at > l.created_at)
        AND NOT EXISTS (
          SELECT 1 FROM lead_reminders r JOIN leads o ON o.id = r.lead_id
          WHERE r.kind = 'rebook' AND o.tg_user_id = l.tg_user_id
            AND r.sent_at > ${now}::timestamptz - interval '30 days')
      ORDER BY l.created_at LIMIT 50`;
    const rebookOn = due.length > 0 && (await autoMessageEnabled("rebook_invite"));
    if (rebookOn) await refreshAutoTexts();
    for (const l of rebookOn ? due : []) {
      const chat = Number(l.tg_user_id);
      if (!(await wantsStatusUpdates(chat))) continue;
      if (!(await claim(l.id, "rebook"))) continue;
      const profile =
        l.live_profile && l.profile_name ? { id: l.live_profile, name: l.profile_name } : null;
      if (
        await notifyClient(
          chat,
          rebookText(profile ? l.profile_name : null, l.locale),
          rebookKeyboard(base, profile, l.locale),
        )
      )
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
    void withDistributedJobLock("job:reminders", async () => {
      let failure: unknown;
      const fail = (what: string) => (e: unknown) => {
        failure ??= e;
        console.error(`[reminders] ${what} failed:`, e);
      };
      // Separate catches: one bad lead must not cost the owner the digest.
      await runReminders().catch(fail("pass"));
      // Monday-morning summary for the owner (sent once per week).
      await maybeSendWeeklyDigest(new Date(), agencyHour()).catch(fail("weekly digest"));
      // Monday and Thursday: profiles in demand whose calendars nobody checked.
      await maybeSendCalendarCheck(new Date(), agencyHour()).catch(fail("calendar check"));
      // Wednesday: models who stopped answering their agent or guests.
      await maybeSendFadingModels(new Date(), agencyHour()).catch(fail("fading models"));
      noteJob("reminders", failure);
    }).catch((e) => {
      noteJob("reminders", e);
      console.error("[reminders] pass failed:", e);
    });
  };
  timer = setInterval(tick, TICK_MS);
  timer.unref?.();
  setTimeout(tick, 30_000).unref?.();
}
