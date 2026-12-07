import { dbAvailable, ensureSchema, sql } from "./db";
import { ensureCalendarSchema } from "./calendar";
import { lastCityOf } from "./evening";
import { habitFor, HABIT_WINDOW_DAYS, type Habit } from "@/lib/foresight";
import { addDays, todayKey } from "@/lib/calendar";
import { FRESH_DAYS } from "@/lib/freshness";

// Storage for «Вечер заранее» (habit in src/lib/foresight.ts, bot side in
// src/bot/evening.ts). Only guests who switched it on are ever written to,
// at most once per habit day, and they switch it off with one button.

let _ready: Promise<void> | null = null;

export function ensureForesightSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    await ensureCalendarSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS evening_foresight (
        tg_user_id BIGINT PRIMARY KEY,
        enabled BOOLEAN NOT NULL DEFAULT true,
        locale TEXT NOT NULL DEFAULT 'ru',
        last_offered_day DATE,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

export async function setForesight(tgUserId: number, on: boolean, locale = "ru"): Promise<void> {
  await ensureForesightSchema();
  await sql()`
    INSERT INTO evening_foresight (tg_user_id, enabled, locale) VALUES (${tgUserId}, ${on}, ${locale})
    ON CONFLICT (tg_user_id) DO UPDATE SET enabled = EXCLUDED.enabled, locale = EXCLUDED.locale,
      updated_at = now()`;
}

export async function foresightOn(tgUserId: number): Promise<boolean> {
  if (!dbAvailable()) return false;
  await ensureForesightSchema();
  const [r] = await sql()<{ enabled: boolean }[]>`
    SELECT enabled FROM evening_foresight WHERE tg_user_id = ${tgUserId}`;
  return !!r?.enabled;
}

export type ForesightOffer = {
  tgUserId: number;
  locale: "ru" | "en" | "ar";
  habit: Habit;
  citySlug: string;
  /** The usual model, when she is published and free that day. */
  profile: { id: string; name: string } | null;
};

/**
 * Offers to send now: guests who switched it on and have a habit for
 * tomorrow. Each guest is marked offered for that day whether or not a habit
 * was found, so a sweep never writes twice.
 */
export async function takeForesightOffers(
  today = todayKey(),
  limit = 200,
): Promise<ForesightOffer[]> {
  if (!dbAvailable()) return [];
  await ensureForesightSchema();
  const tomorrow = addDays(today, 1);
  const guests = await sql()<{ tg_user_id: string; locale: string }[]>`
    UPDATE evening_foresight SET last_offered_day = ${tomorrow}::date
    WHERE tg_user_id IN (
      SELECT tg_user_id FROM evening_foresight
      WHERE enabled AND last_offered_day IS DISTINCT FROM ${tomorrow}::date
      LIMIT ${limit} FOR UPDATE SKIP LOCKED)
    RETURNING tg_user_id, locale`;
  const offers: ForesightOffer[] = [];
  for (const g of guests) {
    const id = Number(g.tg_user_id);
    const history = await sql()<
      { day: string; profile_id: string | null; duration: string | null }[]
    >`
      SELECT date AS day, profile_id, duration FROM leads
      WHERE tg_user_id = ${id} AND date ~ '^\\d{4}-\\d{2}-\\d{2}$'
        AND created_at > now() - make_interval(days => ${HABIT_WINDOW_DAYS + 7})
        AND outcome IS DISTINCT FROM 'lost'`;
    const habit = habitFor(
      history.map((h) => ({ day: h.day, profileId: h.profile_id, duration: h.duration })),
      today,
    );
    if (!habit) continue;
    const citySlug = await lastCityOf(id);
    if (!citySlug) continue;
    let profile: ForesightOffer["profile"] = null;
    if (habit.profileId) {
      const [p] = await sql()<{ id: string; name: string }[]>`
        SELECT p.id, p.name FROM profiles p
        WHERE p.id = ${habit.profileId} AND p.status = 'published' AND NOT p.private
          AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
          AND p.updated_at <= now()
          AND NOT EXISTS (SELECT 1 FROM profile_busy_days b
            WHERE b.profile_id = p.id AND b.day = ${habit.day}::date)`;
      profile = p ?? null;
    }
    offers.push({
      tgUserId: id,
      locale: g.locale === "en" || g.locale === "ar" ? g.locale : "ru",
      habit,
      citySlug,
      profile,
    });
  }
  return offers;
}
