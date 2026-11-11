import { dbAvailable, ensureSchema, sql } from "./db";
import { escapeHtml } from "./html";
import { peakSlots, slotLabel } from "@/lib/demand-heatmap";
import { notifyAdmins } from "./inquiry";
import { getAnalytics, type Analytics } from "./analytics";
import { sourceReport, type SourceRow } from "./sources";
import { addDays, formatDay, todayKey } from "@/lib/calendar";
import {
  CALENDAR_STALE_DAYS,
  getDateDemand,
  getStaleCalendars,
  type DateDemandRow,
  type StaleCalendar,
} from "./calendar";

// Monday morning summary for the owner in the bot: how the past week went
// (visitors, requests, conversion, manager speed, paid access, best profiles)
// against the week before, plus one concrete hint where money is being lost.
// The same numbers live in the admin "Отчёты" tab; this brings them to the
// owner without opening anything.

/** Monday (ISO weekday 1), after this hour on the agency's clock. */
export const DIGEST_HOUR = 10;

let _ready: Promise<void> | null = null;

function ensureDigestSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS owner_digests (
        week TEXT PRIMARY KEY,
        sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

/** ISO weekday of an agency day key: 1 = Monday … 7 = Sunday. */
export function weekday(day: string): number {
  return ((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
}

export type WeekCompare = {
  /** First and last day of the reported week (Monday … Sunday). */
  from: string;
  to: string;
  cur: Analytics;
  prev: { visits: number; leads: number };
  /** New people in the bot this week, by the link they came with. */
  sources?: SourceRow[];
  /** The coming week: requests per date against free public profiles. */
  demand?: { profiles: number; rows: DateDemandRow[] };
};

/** Days of the coming week with requests and at most one free public profile. */
export function tightDays(d: WeekCompare["demand"]): string[] {
  if (!d || d.profiles === 0) return [];
  return d.rows
    .filter((r) => r.requests > 0 && d.profiles - r.busy <= Math.max(1, r.requests))
    .map((r) => r.day);
}

const nf = new Intl.NumberFormat("ru-RU");
const pct = (part: number, whole: number) =>
  whole > 0 ? `${(Math.round((part / whole) * 1000) / 10).toString().replace(".", ",")}%` : "—";

function trend(cur: number, prev: number): string {
  if (prev === 0) return cur > 0 ? " (на прошлой неделе 0)" : "";
  const d = Math.round(((cur - prev) / prev) * 100);
  if (d === 0) return " (как на прошлой неделе)";
  return ` (${d > 0 ? "▲" : "▼"} ${Math.abs(d)}% к прошлой неделе)`;
}

/** The one place the week lost the most money, in plain words. */
export function digestHint(a: Analytics): string | null {
  const t = a.totals;
  if (t.leads > 0 && a.response.taken > 0 && a.response.within1h / a.response.taken < 0.7)
    return "Больше трети заявок ждали ответа дольше часа. Быстрый ответ чаще превращается в заказ: включите уведомления бота у всех менеджеров.";
  if (t.leads > 0 && a.response.taken < t.leads * 0.8)
    return `${t.leads - a.response.taken} заявок так и не взяли в работу. Проверьте вкладку «Заявки».`;
  const idle = a.profiles.find((p) => p.views >= 20 && p.leads === 0);
  if (idle)
    return `Анкету «${escapeHtml(idle.name)}» смотрели ${idle.views} раз, но заявок нет. Обновите фото и описание: смотрят, но не решаются.`;
  if (t.priceVisits >= 10 && t.leads / t.priceVisits < 0.2)
    return "Многие узнают стоимость, но мало кто оставляет заявку. Проверьте, как быстро и как менеджеры отвечают на запрос стоимости.";
  return null;
}

export function digestText(w: WeekCompare): string {
  const a = w.cur;
  const t = a.totals;
  const lines: (string | null)[] = [
    `📊 <b>Итоги недели: ${formatDay(w.from, "ru")} – ${formatDay(w.to, "ru")}</b>`,
    "",
    `Посетители: <b>${nf.format(t.visits)}</b>${trend(t.visits, w.prev.visits)}`,
    `Заявки: <b>${nf.format(t.leads)}</b>${trend(t.leads, w.prev.leads)}`,
    `Конверсия в заявку: <b>${pct(t.leads, t.visits)}</b>`,
    a.response.taken > 0
      ? `Ответ менеджеров: медиана <b>${a.response.medianMinutes ?? "—"} мин</b>, в течение часа ${pct(a.response.within1h, a.response.taken)}`
      : null,
    a.catalogue.available && a.catalogue.payments > 0
      ? `Закрытый каталог: <b>${nf.format(a.catalogue.payments)}</b> оплат, ⭐ ${nf.format(a.catalogue.stars)}`
      : null,
  ];
  const top = a.profiles.filter((p) => p.leads > 0 || p.views > 0).slice(0, 3);
  if (top.length) {
    lines.push("", "<b>Анкеты недели</b>");
    top.forEach((p, i) =>
      lines.push(`${i + 1}. ${escapeHtml(p.name)}: ${p.leads} заяв., ${p.views} просм.`),
    );
  }
  if (a.cities[0]) lines.push("", `Больше всего заявок: ${escapeHtml(a.cities[0].city)}`);
  // When guests wrote most: the window a manager must not miss next week.
  const peak = a.demandHours ? peakSlots(a.demandHours, 1)[0] : undefined;
  if (peak && peak.n > 1) lines.push(`Пик заявок: ${slotLabel(peak)} (${peak.n})`);
  const src = (w.sources ?? []).filter((r) => r.people > 0);
  if (src.length) {
    lines.push("", "<b>Откуда пришли новые люди в бот</b>");
    for (const r of src.slice(0, 3)) {
      lines.push(
        `${escapeHtml(r.label)}: ${r.people} чел. · заявки ${r.requested} · оплатили ${r.paid}`,
      );
    }
    const wasted = src.find((r) => r.own && r.people >= 10 && r.requested === 0 && r.paid === 0);
    if (wasted) {
      lines.push(
        `⚠️ Ссылка «${escapeHtml(wasted.label)}» привела ${wasted.people} чел., но ни одной заявки. Не продлевайте эту рекламу.`,
      );
    }
  }
  const tight = tightDays(w.demand);
  if (tight.length)
    lines.push(
      "",
      `📅 На этой неделе почти не осталось свободных анкет на ${tight.map((d) => formatDay(d, "ru", true)).join(", ")}, а заявки на эти дни уже есть. Проверьте календари или подключите ещё анкеты.`,
    );
  const hint = digestHint(a);
  if (hint) lines.push("", `💡 ${hint}`);
  lines.push("", "Подробно: админка → «Отчёты».");
  return lines.filter((x) => x !== null).join("\n");
}

/**
 * Send last week's summary once, on Monday after DIGEST_HOUR (agency time).
 * Returns true when this call sent it.
 */
export async function maybeSendWeeklyDigest(now = new Date(), hour: number): Promise<boolean> {
  if (!dbAvailable()) return false;
  const today = todayKey(now);
  if (weekday(today) !== 1 || hour < DIGEST_HOUR) return false;
  await ensureDigestSchema();
  const from = addDays(today, -7);
  const claimed = await sql()`
    INSERT INTO owner_digests (week) VALUES (${from}) ON CONFLICT DO NOTHING RETURNING week`;
  if (!claimed.length) return false;
  try {
    await sendDigest(today, from);
  } catch (e) {
    // Release the claim so the next pass retries instead of losing the week.
    await sql()`DELETE FROM owner_digests WHERE week = ${from}`.catch(() => undefined);
    throw e;
  }
  return true;
}

async function sendDigest(today: string, from: string): Promise<void> {
  // getAnalytics counts back from now; Monday 10:00 is close enough to the week's edge.
  const [cur, two, sources, demand] = await Promise.all([
    getAnalytics(7),
    getAnalytics(14),
    sourceReport(7).catch((e) => {
      console.error("[digest] sources failed:", e);
      return [];
    }),
    getDateDemand(7).catch(() => undefined),
  ]);
  const text = digestText({
    from,
    to: addDays(today, -1),
    cur,
    prev: {
      visits: Math.max(0, two.totals.visits - cur.totals.visits),
      leads: Math.max(0, two.totals.leads - cur.totals.leads),
    },
    sources,
    demand,
  });
  await notifyAdmins(text);
}

/** Days the calendar check goes out: Monday and Thursday, before the weekend. */
export const CALENDAR_CHECK_WEEKDAYS = [1, 4] as const;

export function staleCalendarsText(list: StaleCalendar[]): string {
  return [
    "🗓 <b>Проверьте календари анкет</b>",
    "",
    `Гости спрашивают об этих анкетах, а календарь не открывали больше ${CALENDAR_STALE_DAYS} дней:`,
    ...list.map(
      (p) =>
        `• ${escapeHtml(p.name)}: ${p.leads} заяв. за 2 недели${p.checkedAt ? "" : ", календарь ещё ни разу не заполняли"}`,
    ),
    "",
    "Если дни не отмечены, гость видит «свободна» и получает отказ. Админка → «Анкеты» → календарь: отметьте занятые дни или нажмите «Календарь актуален».",
  ].join("\n");
}

/** Twice a week, after DIGEST_HOUR: name the busy profiles whose calendars went stale. */
export async function maybeSendCalendarCheck(now = new Date(), hour: number): Promise<boolean> {
  if (!dbAvailable()) return false;
  const today = todayKey(now);
  if (!(CALENDAR_CHECK_WEEKDAYS as readonly number[]).includes(weekday(today))) return false;
  if (hour < DIGEST_HOUR) return false;
  await ensureDigestSchema();
  const key = `calendars:${today}`;
  const claimed = await sql()`
    INSERT INTO owner_digests (week) VALUES (${key}) ON CONFLICT DO NOTHING RETURNING week`;
  if (!claimed.length) return false;
  try {
    const stale = await getStaleCalendars(now);
    if (!stale.length) return false;
    await notifyAdmins(staleCalendarsText(stale));
    return true;
  } catch (e) {
    await sql()`DELETE FROM owner_digests WHERE week = ${key}`.catch(() => undefined);
    throw e;
  }
}

/** Wednesday, after DIGEST_HOUR: models who are drifting away (see fading-models.ts). */
export async function maybeSendFadingModels(now = new Date(), hour: number): Promise<boolean> {
  if (!dbAvailable()) return false;
  const today = todayKey(now);
  const { FADING_WEEKDAY, fadingEnabled, fadingText, getFadingModels } =
    await import("./fading-models");
  if (weekday(today) !== FADING_WEEKDAY || hour < DIGEST_HOUR) return false;
  if (!(await fadingEnabled())) return false;
  await ensureDigestSchema();
  const key = `fading:${today}`;
  const claimed = await sql()`
    INSERT INTO owner_digests (week) VALUES (${key}) ON CONFLICT DO NOTHING RETURNING week`;
  if (!claimed.length) return false;
  try {
    const list = await getFadingModels();
    if (!list.length) return false;
    await notifyAdmins(fadingText(list), undefined, "profiles");
    return true;
  } catch (e) {
    await sql()`DELETE FROM owner_digests WHERE week = ${key}`.catch(() => undefined);
    throw e;
  }
}
