import { dbAvailable, ensureSchema, sql } from "./db";
import { escapeHtml, guestLocale, notifyClient } from "./inquiry";
import { wantsStatusUpdates } from "./crm";
import { guestHoursNow } from "./reminders";
import { webAppUrl } from "./webapp-url";
import { cityName } from "@/lib/cities";
import { priceGuideOf, priceGuideShort } from "@/lib/price-guide";

// "New in your city": a guest who has already asked for a model in Moscow is
// the most likely to ask again when someone new appears there. One discreet
// message with up to three new profiles, never more than once a week, only for
// guests who keep bot messages on, and never about a profile they already
// asked for.

/** A profile counts as new for this many days after it was added. */
export const NEW_PROFILE_DAYS = 3;
/** At most one such message per guest in this many days. */
export const NEW_IN_CITY_EVERY_DAYS = 7;
/** Guests whose last request is older than this are not written to. */
export const NEW_IN_CITY_GUEST_DAYS = 180;
const MAX_PER_MESSAGE = 3;

export type NewProfile = {
  id: string;
  name: string;
  age: number;
  city: string;
  price: string | null;
};

let _ready: Promise<void> | null = null;

function ensureAlertSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS new_profile_alerts (
        tg_user_id BIGINT NOT NULL,
        profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (tg_user_id, profile_id)
      )
    `;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

export function newInCityText(list: NewProfile[], locale?: string | null): string {
  const lang = guestLocale(locale);
  const city = escapeHtml(cityName(list[0].city, lang));
  const lines = list
    .map((p) => `• ${escapeHtml(p.name)}, ${p.age}${p.price ? ` · ${escapeHtml(p.price)}` : ""}`)
    .join("\n");
  if (lang === "ru")
    return `✦ ${list.length > 1 ? "Новые анкеты" : "Новая анкета"} в городе ${city}:\n${lines}\n\nЕсли захотите познакомиться, нажмите кнопку ниже, консьерж ответит лично. Отключить такие сообщения можно в разделе «Мой профиль».`;
  if (lang === "ar")
    return `✦ ${list.length > 1 ? "ملفات جديدة" : "ملف جديد"} في ${city}:\n${lines}\n\nإذا رغبت في التعارف فاضغط الزر أدناه وسيرد الكونسيرج شخصياً. يمكنك إيقاف هذه الرسائل من «ملفي».`;
  return `✦ ${list.length > 1 ? "New profiles" : "A new profile"} in ${city}:\n${lines}\n\nIf you would like to meet, tap the button below and the concierge will reply personally. You can turn these messages off in “My profile”.`;
}

export function newInCityKeyboard(base: string, list: NewProfile[]) {
  return {
    inline_keyboard: list.map((p) => [
      { text: `${p.name}, ${p.age}`.slice(0, 64), web_app: { url: `${base}/profiles/${p.id}` } },
    ]),
  };
}

/** One pass: tell returning guests about new profiles in their city. */
export async function runNewInCity(now = new Date()): Promise<number> {
  const base = webAppUrl();
  if (!dbAvailable() || !base || !guestHoursNow(now)) return 0;
  await ensureAlertSchema();
  const s = sql();
  // Guest × new profile pairs: the guest asked for a model in that city
  // before, has no request in the last 3 days (the manager is already talking
  // to them), and has not heard from us about new profiles this week.
  const rows = await s<
    {
      tg_user_id: string;
      locale: string | null;
      id: string;
      name: string;
      age: number;
      city_slug: string;
      price_from: number | null;
      price_currency: string | null;
      price_unit: string | null;
    }[]
  >`
    WITH fresh AS (
      SELECT id, name, age, city_slug, price_from, price_currency, price_unit, created_at
      FROM profiles
      WHERE status = 'published' AND NOT private AND city_slug <> ''
        AND availability <> 'unavailable'
        AND created_at > ${now}::timestamptz - make_interval(days => ${NEW_PROFILE_DAYS}::int)
    ),
    guests AS (
      SELECT DISTINCT ON (l.tg_user_id, p.city_slug) l.tg_user_id, p.city_slug, l.locale
      FROM leads l JOIN profiles p ON p.id = l.profile_id
      WHERE l.tg_user_id IS NOT NULL AND p.city_slug <> ''
        AND l.created_at > ${now}::timestamptz - make_interval(days => ${NEW_IN_CITY_GUEST_DAYS}::int)
      ORDER BY l.tg_user_id, p.city_slug, l.created_at DESC
    )
    SELECT g.tg_user_id::text AS tg_user_id, g.locale, f.id, f.name, f.age, f.city_slug,
      f.price_from, f.price_currency, f.price_unit
    FROM guests g JOIN fresh f ON f.city_slug = g.city_slug
    WHERE NOT EXISTS (
        SELECT 1 FROM leads o WHERE o.tg_user_id = g.tg_user_id
          AND (o.profile_id = f.id OR o.created_at > ${now}::timestamptz - interval '3 days'))
      AND NOT EXISTS (
        SELECT 1 FROM new_profile_alerts a WHERE a.tg_user_id = g.tg_user_id
          AND (a.profile_id = f.id
            OR a.sent_at > ${now}::timestamptz - make_interval(days => ${NEW_IN_CITY_EVERY_DAYS}::int)))
    ORDER BY g.tg_user_id, f.created_at DESC
    LIMIT 500`;

  // One message per guest, about one city (the first one met).
  const byGuest = new Map<string, { locale: string | null; list: NewProfile[] }>();
  for (const r of rows) {
    const g = byGuest.get(r.tg_user_id) ?? { locale: r.locale, list: [] };
    byGuest.set(r.tg_user_id, g);
    if (g.list.length >= MAX_PER_MESSAGE || (g.list[0] && g.list[0].city !== r.city_slug)) continue;
    const guide = priceGuideOf(r.price_from, r.price_currency, r.price_unit);
    g.list.push({
      id: r.id,
      name: r.name,
      age: r.age,
      city: r.city_slug,
      price: guide ? priceGuideShort(guide, guestLocale(r.locale)) : null,
    });
  }

  let sent = 0;
  for (const [guest, { locale, list }] of byGuest) {
    const chat = Number(guest);
    if (!(await wantsStatusUpdates(chat))) continue;
    // Claim every profile first: a second instance running the same pass
    // skips the guest instead of sending a duplicate.
    const claimed = await s`
      INSERT INTO new_profile_alerts (tg_user_id, profile_id)
      SELECT ${chat}, unnest(${list.map((p) => p.id)}::uuid[])
      ON CONFLICT DO NOTHING RETURNING profile_id`;
    if (claimed.length < list.length) continue;
    if (await notifyClient(chat, newInCityText(list, locale), newInCityKeyboard(base, list)))
      sent++;
  }
  return sent;
}
