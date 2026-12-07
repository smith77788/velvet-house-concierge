import { escapeHtml } from "./html";
import { dbAvailable, sql } from "./db";
import { ensureCalendarSchema } from "./calendar";
import { webAppUrl } from "./webapp-url";
import { formatDay, isDayKey } from "@/lib/calendar";
import { FRESH_DAYS } from "@/lib/freshness";
import { priceGuideOf, priceGuideShort } from "@/lib/price-guide";

// A request for a model who is booked that day (or away) is the request most
// often lost: the manager has to hunt for someone else while the guest cools
// off. The manager's card says so at once and lists who is free in the same
// city, so a replacement is offered in the first reply.

export const MAX_ALTERNATIVES = 3;

export type Alternative = {
  id: string;
  name: string;
  age: number;
  price: string | null;
};

export type RequestedProfileState = {
  reason: "busy" | "unavailable";
  day: string | null;
  alternatives: Alternative[];
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Null when the requested profile is free that day (or nothing is known). */
export async function requestedProfileState(
  profileId: string | null | undefined,
  date: string | null | undefined,
): Promise<RequestedProfileState | null> {
  if (!dbAvailable() || !profileId || !UUID_RE.test(profileId)) return null;
  await ensureCalendarSchema();
  const day = date && isDayKey(date) ? date : null;
  const s = sql();
  const [p] = await s<{ availability: string; busy: boolean }[]>`
    SELECT p.availability,
      (${day}::date IS NOT NULL AND EXISTS (
        SELECT 1 FROM profile_busy_days b WHERE b.profile_id = p.id AND b.day = ${day}::date
      )) AS busy
    FROM profiles p
    WHERE p.id = ${profileId}
      AND p.status = 'published' AND NOT p.private
      AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
      AND p.updated_at <= now()`;
  if (!p) return null;
  const reason = p.busy ? "busy" : p.availability === "unavailable" ? "unavailable" : null;
  if (!reason) return null;

  const rows = await s<
    {
      id: string;
      name: string;
      age: number;
      price_from: number | null;
      price_currency: string | null;
      price_unit: string | null;
    }[]
  >`
    WITH wanted AS (
      SELECT city_slug FROM profiles WHERE id = ${profileId} AND city_slug <> ''
      UNION SELECT city_slug FROM profile_locations WHERE profile_id = ${profileId}
    )
    SELECT p.id, p.name, p.age, p.price_from, p.price_currency, p.price_unit
    FROM profiles p
    WHERE p.id <> ${profileId}
      AND p.status = 'published' AND NOT p.private
      AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
      AND p.updated_at <= now()
      AND p.availability <> 'unavailable'
      AND (p.city_slug IN (SELECT city_slug FROM wanted) OR EXISTS (
        SELECT 1 FROM profile_locations pl
        WHERE pl.profile_id = p.id AND pl.city_slug IN (SELECT city_slug FROM wanted)
      ))
      AND (${day}::date IS NULL OR NOT EXISTS (
        SELECT 1 FROM profile_busy_days b WHERE b.profile_id = p.id AND b.day = ${day}::date
      ))
    ORDER BY (p.availability = 'available') DESC, COALESCE(p.top_until > now(), false) DESC,
      p.updated_at DESC
    LIMIT ${MAX_ALTERNATIVES}`;
  return {
    reason,
    day,
    alternatives: rows.map((r) => {
      const g = priceGuideOf(r.price_from, r.price_currency, r.price_unit);
      return { id: r.id, name: r.name, age: r.age, price: g ? priceGuideShort(g, "ru") : null };
    }),
  };
}

/** Lines for the manager's card (Telegram HTML). */
export function formatAlternatives(state: RequestedProfileState, appUrl = webAppUrl()): string {
  const head =
    state.reason === "busy" && state.day
      ? `⚠️ <b>Анкета занята ${escapeHtml(formatDay(state.day, "ru"))}</b> по календарю.`
      : "⚠️ <b>Анкета отмечена как недоступная.</b>";
  if (state.alternatives.length === 0)
    return `${head}\nСвободных анкет в этом городе не нашлось: предложите гостю другую дату.`;
  const items = state.alternatives.map((a) => {
    const label = `${escapeHtml(a.name)}, ${a.age}`;
    const name = appUrl
      ? `<a href="${escapeHtml(`${appUrl}/profiles/${a.id}`)}">${label}</a>`
      : label;
    return `• ${name}${a.price ? ` · ${escapeHtml(a.price)}` : ""}`;
  });
  return `${head}\nМожно сразу предложить свободных в этом городе:\n${items.join("\n")}`;
}

// ---- one tap: send the free alternatives to the guest ----

export const OFFER_CALLBACK = "alt";

const langOf = (locale?: string | null): "ru" | "en" | "ar" => {
  const l = (locale ?? "").trim().toLowerCase();
  return !l || l.startsWith("ru") ? "ru" : l.startsWith("ar") ? "ar" : "en";
};

/** Extra row under the manager's card when the guest can be written to in the bot. */
export function offerRow(leadId: string) {
  return [{ text: "↪ Предложить гостю замену", callback_data: `${OFFER_CALLBACK}:${leadId}` }];
}

export function offerText(
  state: RequestedProfileState,
  profileName: string | null,
  locale?: string | null,
): string {
  const lang = langOf(locale);
  const name = profileName ? escapeHtml(profileName) : null;
  const day = state.reason === "busy" && state.day ? formatDay(state.day, lang, true) : null;
  if (lang === "ru")
    return `✦ ${name ?? "Выбранная модель"} ${day ? `занята ${day}` : "сейчас недоступна"}.\nКонсьерж предлагает тех, кто свободен${day ? " в этот день" : ""} в вашем городе. Если хотите именно ${name ? "её" : "эту модель"}, нажмите «Другая дата».`;
  if (lang === "ar")
    return `✦ ${name ?? "العارضة المختارة"} ${day ? `مشغولة في ${day}` : "غير متاحة حالياً"}.\nيقترح الكونسيرج من هن متاحات${day ? " في ذلك اليوم" : ""} في مدينتك. إذا كنت تريدها هي بالذات فاضغط «تاريخ آخر».`;
  return `✦ ${name ?? "The model you chose"} is ${day ? `booked on ${day}` : "unavailable at the moment"}.\nThe concierge suggests who is free${day ? " that day" : ""} in your city. If you want her in particular, tap “Another date”.`;
}

export function offerKeyboard(
  base: string,
  state: RequestedProfileState,
  profileId: string,
  locale?: string | null,
) {
  const lang = langOf(locale);
  const other = lang === "ru" ? "Другая дата" : lang === "ar" ? "تاريخ آخر" : "Another date";
  return {
    inline_keyboard: [
      ...state.alternatives.map((a) => [
        {
          text: `✦ ${a.name}, ${a.age}`.slice(0, 64),
          web_app: { url: `${base}/profiles/${a.id}` },
        },
      ]),
      [{ text: other, web_app: { url: `${base}/book/${profileId}` } }],
    ],
  };
}

export type OfferResult = "sent" | "already" | "no_guest" | "none" | "failed";

/** Send the guest of a lead the free alternatives, once. */
export async function offerAlternatives(leadId: string): Promise<OfferResult> {
  const { getLeadById } = await import("./db");
  const lead = await getLeadById(leadId);
  const base = webAppUrl();
  if (!lead?.tg_user_id || !lead.profile_id || !base) return "no_guest";
  const state = await requestedProfileState(lead.profile_id, lead.date);
  if (!state || state.alternatives.length === 0) return "none";
  const { ensureReminderSchema } = await import("./reminders");
  await ensureReminderSchema();
  const claimed = await sql()`
    INSERT INTO lead_reminders (lead_id, kind) VALUES (${leadId}, 'alt')
    ON CONFLICT DO NOTHING RETURNING lead_id`;
  if (claimed.length === 0) return "already";
  const { notifyClient } = await import("./inquiry");
  const ok = await notifyClient(
    Number(lead.tg_user_id),
    offerText(state, lead.profile_name, lead.locale),
    offerKeyboard(base, state, lead.profile_id, lead.locale),
  );
  // Not delivered now may still be retried in the background: keep the claim
  // so a second tap never sends the guest the same offer twice.
  return ok ? "sent" : "failed";
}
