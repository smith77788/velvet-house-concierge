import { dbAvailable, ensureSchema, getSettings, sql } from "./db";
import { escapeHtml as esc } from "./html";
import { adminIds } from "./telegram-auth";
import { ensureAnalyticsSchema } from "./analytics";
import { ensureCalendarSchema, CALENDAR_STALE_DAYS } from "./calendar";
import { ensureListingSchema } from "./listings";
import { ensureModelChatSchema } from "./model-chat";
import { ensureModelAgentSchema } from "./model-agent";
import { cityName } from "@/lib/cities";
import { formatAmount, type PriceCurrency } from "@/lib/price-guide";

// Monday report for the people behind the profiles: the model's own account
// (or whoever placed the profile) gets how her profile did last week — views,
// favourites, requests and chats against the week before, her place in her
// city by views — and at most two concrete things that would bring more
// requests (a stale calendar, too few photos, no agent rules). The agency
// sees the same numbers in the admin; this keeps the models engaged and
// their profiles current without a manager having to chase them.
// Off for everyone with /set model_weekly 0; a model can stop it herself.

export const MODEL_WEEKLY_SETTING = "model_weekly";
/** Monday, after this hour on the agency's clock. */
export const MODEL_WEEKLY_HOUR = 12;
/** Fewer photos than this earns the "add photos" tip. */
export const MIN_PHOTOS = 4;
/** People written to in one pass, so a big base is reached gradually. */
export const BATCH = 25;

let _ready: Promise<void> | null = null;

export function ensureModelWeeklySchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    await ensureAnalyticsSchema();
    await ensureCalendarSchema();
    await ensureListingSchema();
    await ensureModelChatSchema();
    await ensureModelAgentSchema();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS model_weekly_sent (
        tg_user_id BIGINT NOT NULL,
        week TEXT NOT NULL,
        sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (tg_user_id, week)
      )`;
    await s`
      CREATE TABLE IF NOT EXISTS model_weekly_optout (
        tg_user_id BIGINT PRIMARY KEY,
        stopped_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

export async function modelWeeklyEnabled(): Promise<boolean> {
  const s = await getSettings().catch(() => ({}) as Record<string, string>);
  return (s[MODEL_WEEKLY_SETTING] ?? "").trim() !== "0";
}

export type ModelTip = "price" | "calendar" | "photos" | "agent";

/** A price this much above the city's median is "noticeably higher". */
export const PRICE_HIGH = 1.25;
/** The price hint needs this many comparable profiles in the city… */
export const PRICE_PEERS = 5;
/** …and enough views without a single request to suspect the price. */
export const PRICE_MIN_VIEWS = 15;

/** The profile's price against comparable profiles in its city. */
export type PriceCompare = { from: number; median: number; currency: PriceCurrency };

export type ModelWeekProfile = {
  id: string;
  name: string;
  city: string;
  views: number;
  viewsPrev: number;
  favorites: number;
  requests: number;
  chats: number;
  /** Place among the city's published profiles by views (1 = most viewed). */
  cityRank: number;
  cityTotal: number;
  tips: ModelTip[];
  price: PriceCompare | null;
  /** The person placed it themselves and may buy a spot at the top now. */
  canBoost: boolean;
};

export type DueModelWeekly = {
  userId: number;
  week: string;
  profiles: ModelWeekProfile[];
};

type Row = {
  id: string;
  name: string;
  city_slug: string;
  to_id: string;
  views: number;
  views_prev: number;
  favorites: number;
  requests: number;
  chats: number;
  city_rank: number;
  city_total: number;
  photos: number;
  calendar_fresh: boolean;
  has_agent: boolean;
  price_from: number | null;
  price_currency: string | null;
  price_median: number | null;
  can_boost: boolean;
};

/** What would most likely bring more requests, most useful first, at most two. */
export function pickTips(r: {
  requests: number;
  views?: number;
  photos: number;
  calendarFresh: boolean;
  hasAgent: boolean;
  price?: PriceCompare | null;
}): ModelTip[] {
  const tips: ModelTip[] = [];
  // Many views and no request at a price well above the city's usual one.
  if (
    r.price &&
    r.requests === 0 &&
    (r.views ?? 0) >= PRICE_MIN_VIEWS &&
    r.price.from >= r.price.median * PRICE_HIGH
  )
    tips.push("price");
  if (!r.calendarFresh) tips.push("calendar");
  if (r.photos < MIN_PHOTOS) tips.push("photos");
  if (!r.hasAgent) tips.push("agent");
  // A calendar matters most once guests are asking; before that, photos do.
  const cal = tips.indexOf("calendar");
  const photos = tips.indexOf("photos");
  if (r.requests === 0 && cal >= 0 && photos > cal) {
    tips[cal] = "photos";
    tips[photos] = "calendar";
  }
  return tips.slice(0, 2);
}

/**
 * The people due this week's report, each claimed (once per person and week)
 * before it is returned. `week` is the Monday the report goes out.
 */
export async function takeDueModelWeeklies(week: string, limit = BATCH): Promise<DueModelWeekly[]> {
  if (!dbAvailable() || !(await modelWeeklyEnabled())) return [];
  await ensureModelWeeklySchema();
  const s = sql();
  const admins = adminIds();
  const rows = await s<Row[]>`
    WITH v AS (
      SELECT profile_id,
        COUNT(*) FILTER (WHERE kind = 'profile_view' AND created_at > now() - interval '7 days')::int AS cur,
        COUNT(*) FILTER (WHERE kind = 'profile_view' AND created_at <= now() - interval '7 days')::int AS prev,
        COUNT(*) FILTER (WHERE kind = 'favorite' AND created_at > now() - interval '7 days')::int AS fav
      FROM events
      WHERE profile_id IS NOT NULL AND created_at > now() - interval '14 days'
      GROUP BY profile_id
    ), ranked AS (
      SELECT p.id, p.name, p.city_slug,
        COALESCE(p.chat_tg_id, p.model_tg_id, p.owner_tg_id) AS to_id,
        COALESCE(v.cur, 0) AS views, COALESCE(v.prev, 0) AS views_prev, COALESCE(v.fav, 0) AS favorites,
        RANK() OVER (PARTITION BY p.city_slug ORDER BY COALESCE(v.cur, 0) DESC)::int AS city_rank,
        COUNT(*) OVER (PARTITION BY p.city_slug)::int AS city_total
      FROM profiles p
      LEFT JOIN v ON v.profile_id = p.id::text
      WHERE p.status = 'published'
    ), prices AS (
      SELECT city_slug, COALESCE(price_currency, '') AS currency, COALESCE(price_unit, '') AS unit,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY price_from)::int AS median, COUNT(*)::int AS n
      FROM profiles
      WHERE status = 'published' AND price_from > 0
      GROUP BY 1, 2, 3
    ), due AS (
      SELECT DISTINCT r.to_id FROM ranked r
      WHERE r.to_id IS NOT NULL
        AND NOT (r.to_id = ANY(${admins.length ? admins : [0]}::bigint[]))
        AND NOT EXISTS (SELECT 1 FROM model_weekly_optout o WHERE o.tg_user_id = r.to_id)
        AND NOT EXISTS (SELECT 1 FROM model_weekly_sent x
          WHERE x.tg_user_id = r.to_id AND x.week = ${week})
      ORDER BY r.to_id
      LIMIT ${limit}
    )
    SELECT r.id::text AS id, r.name, r.city_slug, r.to_id::text AS to_id,
      r.views, r.views_prev, r.favorites, r.city_rank, r.city_total,
      (SELECT COUNT(*)::int FROM leads l
        WHERE l.profile_id::text = r.id::text AND l.created_at > now() - interval '7 days') AS requests,
      (SELECT COUNT(*)::int FROM model_chats m
        WHERE m.profile_id::text = r.id::text AND m.created_at > now() - interval '7 days') AS chats,
      (SELECT COUNT(*)::int FROM photos ph WHERE ph.profile_id::text = r.id::text) AS photos,
      EXISTS (SELECT 1 FROM profile_calendar_checks c
        WHERE c.profile_id::text = r.id::text
          AND c.checked_at > now() - make_interval(days => ${CALENDAR_STALE_DAYS}::int)) AS calendar_fresh,
      EXISTS (SELECT 1 FROM model_agent_rules a WHERE a.profile_id::text = r.id::text) AS has_agent,
      p.price_from, p.price_currency, pr.median AS price_median,
      (p.owner_tg_id = r.to_id AND p.moderation = 'approved'
        AND (p.top_until IS NULL OR p.top_until < now())) AS can_boost
    FROM ranked r JOIN due d ON d.to_id = r.to_id
    JOIN profiles p ON p.id = r.id
    LEFT JOIN prices pr ON pr.city_slug = p.city_slug
      AND pr.currency = COALESCE(p.price_currency, '') AND pr.unit = COALESCE(p.price_unit, '')
      AND pr.n >= ${PRICE_PEERS} AND p.price_from > 0
    ORDER BY r.to_id, r.name`;
  const byUser = new Map<number, ModelWeekProfile[]>();
  for (const r of rows) {
    const userId = Number(r.to_id);
    const list = byUser.get(userId) ?? [];
    const price: PriceCompare | null =
      r.price_from && r.price_median
        ? {
            from: r.price_from,
            median: r.price_median,
            currency: (r.price_currency || "RUB") as PriceCurrency,
          }
        : null;
    list.push({
      id: r.id,
      name: r.name,
      city: r.city_slug,
      views: r.views,
      viewsPrev: r.views_prev,
      favorites: r.favorites,
      requests: r.requests,
      chats: r.chats,
      cityRank: r.city_rank,
      cityTotal: r.city_total,
      price,
      canBoost: r.can_boost === true,
      tips: pickTips({
        requests: r.requests,
        views: r.views,
        price,
        photos: r.photos,
        calendarFresh: r.calendar_fresh,
        hasAgent: r.has_agent,
      }),
    });
    byUser.set(userId, list);
  }
  const due: DueModelWeekly[] = [];
  for (const [userId, profiles] of byUser) {
    const claimed = await s`
      INSERT INTO model_weekly_sent (tg_user_id, week) VALUES (${userId}, ${week})
      ON CONFLICT DO NOTHING RETURNING tg_user_id`;
    if (claimed.length) due.push({ userId, week, profiles });
  }
  return due;
}

/** "Не присылать": the model stops her own report. */
export async function stopModelWeekly(userId: number): Promise<void> {
  if (!dbAvailable()) return;
  await ensureModelWeeklySchema();
  await sql()`
    INSERT INTO model_weekly_optout (tg_user_id) VALUES (${userId}) ON CONFLICT DO NOTHING`;
}

/** "+12 %", "−30 %", or "" when there is nothing to compare with. */
export function trend(cur: number, prev: number): string {
  if (prev <= 0) return "";
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return " (как неделей раньше)";
  return pct > 0 ? ` (+${pct}% к прошлой неделе)` : ` (−${Math.abs(pct)}% к прошлой неделе)`;
}

function priceTip(p: PriceCompare): string {
  const fmt = (from: number) => formatAmount({ from, currency: p.currency }, "ru");
  return `💰 Анкету смотрят, но заявок нет. Ваша цена от ${fmt(p.from)}, а у похожих анкет в городе обычно от ${fmt(p.median)}. Попробуйте обсудить цену с менеджером.`;
}

const TIP_TEXT: Record<Exclude<ModelTip, "price">, string> = {
  calendar:
    "🗓 Отметьте занятые дни в календаре: гости видят «свободна» и пишут, а отказ на занятый день отталкивает их.",
  photos: `📸 Добавьте свежие фото: анкеты с ${MIN_PHOTOS} и больше фото смотрят и выбирают заметно чаще.`,
  agent:
    "🤖 Включите агента (/agent): он сам отклонит неподходящие запросы и спросит вас одной кнопкой об остальных.",
};

function profileBlock(p: ModelWeekProfile, many: boolean): string[] {
  const lines: string[] = [];
  if (many) lines.push(`<b>${esc(p.name)}</b>`);
  lines.push(`👁 Просмотры: <b>${p.views}</b>${trend(p.views, p.viewsPrev)}`);
  if (p.favorites) lines.push(`♥ Добавили в избранное: <b>${p.favorites}</b>`);
  lines.push(
    `✉️ Заявки: <b>${p.requests}</b>${p.chats ? ` · личные чаты: <b>${p.chats}</b>` : ""}`,
  );
  if (p.views > 0 && p.cityTotal > 1) {
    const city = cityName(p.city, "ru");
    lines.push(
      p.cityRank <= 3
        ? `🏆 ${p.cityRank}-е место по просмотрам${city ? ` в городе ${esc(city)}` : ""} из ${p.cityTotal}`
        : `📍 ${p.cityRank}-е место по просмотрам${city ? ` в городе ${esc(city)}` : ""} из ${p.cityTotal}`,
    );
  }
  for (const tip of p.tips)
    if (tip !== "price") lines.push(TIP_TEXT[tip]);
    else if (p.price) lines.push(priceTip(p.price));
  return lines;
}

/** The report's text (Russian, like the rest of the model-facing bot). */
export function modelWeeklyText(d: Pick<DueModelWeekly, "profiles">): string {
  const many = d.profiles.length > 1;
  const quiet = d.profiles.every((p) => p.views === 0 && p.requests === 0);
  const head = many
    ? "📊 <b>Ваши анкеты за неделю</b>"
    : `📊 <b>${esc(d.profiles[0].name)} · итоги недели</b>`;
  const lines = [head, ""];
  d.profiles.forEach((p, i) => {
    if (i) lines.push("");
    lines.push(...profileBlock(p, many));
  });
  lines.push(
    "",
    quiet
      ? "Неделя была тихой. Свежие фото и актуальный календарь — самый быстрый способ это изменить."
      : "Спасибо, что вы с нами. Хорошей недели!",
  );
  return lines.join("\n");
}
