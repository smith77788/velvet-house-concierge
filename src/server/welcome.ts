import { dbAvailable, getSettings, sql } from "./db";
import { adminIds } from "./telegram-auth";
import { ALL_CITIES, ensureClubSchema, extendAccess, logAccess } from "./club";
import { isNewToClub } from "./gifts";

// Welcome series: a person who opened the bot but has not sent a request yet
// gets three short, useful messages over three days, then nothing more.
//   1. ≥ 1 hour:  three profiles picked for them (their city when known).
//   2. ≥ 1 day:   how it works and why it is safe, in three steps.
//   3. ≥ 3 days:  48 hours in the closed catalogue on the house (18+ confirmed
//                 by a button), when there are closed profiles to see.
// It stops at once when they send a request, block the bot or tap "Не
// присылать", and the owner can turn it off with /set welcome_series 0.
// Only people who started the bot in the last WINDOW_DAYS days are written to,
// so a deploy never messages the old base.

export const WELCOME_STEPS = [
  { step: 1, afterHours: 1 },
  { step: 2, afterHours: 24 },
  { step: 3, afterHours: 72 },
] as const;
export type WelcomeStep = 1 | 2 | 3;

/** A later step waits at least this long after the previous one. */
export const MIN_GAP_HOURS = 20;
export const WINDOW_DAYS = 7;
export const TRIAL_DAYS = 2;
export const WELCOME_SETTING = "welcome_series";

let _ready: Promise<void> | null = null;

export function ensureWelcomeSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureClubSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS welcome_series (
        tg_user_id BIGINT PRIMARY KEY,
        step INT NOT NULL DEFAULT 0,
        last_sent_at TIMESTAMPTZ,
        stopped_at TIMESTAMPTZ,
        trial_at TIMESTAMPTZ
      )
    `;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

export type WelcomeDue = {
  userId: number;
  step: WelcomeStep;
  city: string;
  locale: string | null;
};

/** Which step (if any) is due, from hours since /start and since the last step. */
export function dueStep(
  sent: number,
  hoursSinceStart: number,
  hoursSinceLast: number | null,
): WelcomeStep | null {
  const next = WELCOME_STEPS.find((s) => s.step === sent + 1);
  if (!next || hoursSinceStart < next.afterHours) return null;
  if (hoursSinceLast !== null && hoursSinceLast < MIN_GAP_HOURS) return null;
  return next.step;
}

export async function welcomeEnabled(): Promise<boolean> {
  const s = await getSettings().catch(() => ({}) as Record<string, string>);
  return (s[WELCOME_SETTING] ?? "").trim() !== "0";
}

/**
 * Claim the steps due now and mark them sent in one statement, so a step goes
 * out at most once even if two sweeps overlap.
 */
export async function takeDueWelcome(limit = 50): Promise<WelcomeDue[]> {
  if (!dbAvailable() || !(await welcomeEnabled())) return [];
  await ensureWelcomeSchema();
  const s = sql();
  const admins = adminIds();
  const rows = await s<
    {
      tg_user_id: number;
      sent: number;
      h_start: number;
      h_last: number | null;
      city: string;
      locale: string | null;
    }[]
  >`
    SELECT c.tg_user_id, COALESCE(w.step, 0) AS sent,
      EXTRACT(EPOCH FROM now() - c.bot_started_at) / 3600 AS h_start,
      EXTRACT(EPOCH FROM now() - w.last_sent_at) / 3600 AS h_last,
      c.city, COALESCE(c.locale, c.language_code) AS locale
    FROM clients c
    LEFT JOIN welcome_series w ON w.tg_user_id = c.tg_user_id
    WHERE c.tg_user_id IS NOT NULL
      AND c.bot_started_at > now() - make_interval(days => ${WINDOW_DAYS})
      AND c.bot_blocked_at IS NULL
      AND w.stopped_at IS NULL
      AND COALESCE(w.step, 0) < ${WELCOME_STEPS.length}
      AND NOT (c.tg_user_id = ANY(${admins.length ? admins : [0]}::bigint[]))
      AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.tg_user_id = c.tg_user_id)
    ORDER BY c.bot_started_at
    LIMIT ${limit}`;
  const due: WelcomeDue[] = [];
  for (const r of rows) {
    const step = dueStep(r.sent, Number(r.h_start), r.h_last === null ? null : Number(r.h_last));
    if (!step) continue;
    const claimed = await s`
      INSERT INTO welcome_series (tg_user_id, step, last_sent_at)
      VALUES (${r.tg_user_id}, ${step}, now())
      ON CONFLICT (tg_user_id) DO UPDATE SET step = EXCLUDED.step, last_sent_at = now()
      WHERE welcome_series.step = ${step - 1} AND welcome_series.stopped_at IS NULL
      RETURNING tg_user_id`;
    if (claimed.length) {
      due.push({ userId: Number(r.tg_user_id), step, city: r.city ?? "", locale: r.locale });
    }
  }
  return due;
}

/** "Не присылать": no more welcome messages to this person. */
export async function stopWelcome(userId: number): Promise<void> {
  await ensureWelcomeSchema();
  await sql()`
    INSERT INTO welcome_series (tg_user_id, step, stopped_at) VALUES (${userId}, 0, now())
    ON CONFLICT (tg_user_id) DO UPDATE SET stopped_at = COALESCE(welcome_series.stopped_at, now())`;
}

export type TrialResult =
  { ok: true; expiresAt: Date } | { ok: false; reason: "not_new" | "not_offered" | "already" };

/**
 * The welcome trial: 48 hours in every city of the closed catalogue, once per
 * person, only for someone who reached step 3 and has never had access.
 */
export async function claimWelcomeTrial(userId: number): Promise<TrialResult> {
  await ensureWelcomeSchema();
  const [w] = await sql()<{ step: number; trial_at: Date | null }[]>`
    SELECT step, trial_at FROM welcome_series WHERE tg_user_id = ${userId}`;
  if (!w || w.step < 3) return { ok: false, reason: "not_offered" };
  if (w.trial_at) return { ok: false, reason: "already" };
  if (!(await isNewToClub(userId))) return { ok: false, reason: "not_new" };
  return await sql().begin(async (tx): Promise<TrialResult> => {
    const claimed = await tx`
      UPDATE welcome_series SET trial_at = now()
      WHERE tg_user_id = ${userId} AND trial_at IS NULL RETURNING tg_user_id`;
    if (!claimed.length) return { ok: false, reason: "already" };
    const expiresAt = await extendAccess(tx, userId, ALL_CITIES, TRIAL_DAYS);
    // Only the "access ended, continue?" reminder, not "ends in 3 days" at once.
    await tx`
      UPDATE club_access SET reminder_stage = 1
      WHERE tg_user_id = ${userId} AND scope = ${ALL_CITIES}`;
    await logAccess(tx, {
      userId,
      scope: ALL_CITIES,
      action: "grant",
      source: "welcome",
      days: TRIAL_DAYS,
      expiresAt,
      actor: { first_name: "приветственный доступ" },
    });
    return { ok: true, expiresAt };
  });
}

export type WelcomeStats = {
  started: number;
  reached: number[];
  requested: number;
  trials: number;
};

/** For the owner: how many new people got each step and how many then wrote a request. */
export async function welcomeStats(days = 30): Promise<WelcomeStats> {
  await ensureWelcomeSchema();
  const [r] = await sql()<
    { s1: number; s2: number; s3: number; requested: number; trials: number; started: number }[]
  >`
    SELECT
      (SELECT COUNT(*)::int FROM clients
        WHERE bot_started_at > now() - make_interval(days => ${days})) AS started,
      COUNT(*) FILTER (WHERE w.step >= 1)::int AS s1,
      COUNT(*) FILTER (WHERE w.step >= 2)::int AS s2,
      COUNT(*) FILTER (WHERE w.step >= 3)::int AS s3,
      COUNT(*) FILTER (WHERE w.trial_at IS NOT NULL)::int AS trials,
      -- The series only starts for people without a request, so any request now is a conversion.
      COUNT(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM leads l WHERE l.tg_user_id = w.tg_user_id))::int AS requested
    FROM welcome_series w
    WHERE w.last_sent_at > now() - make_interval(days => ${days})`;
  return {
    started: r?.started ?? 0,
    reached: [r?.s1 ?? 0, r?.s2 ?? 0, r?.s3 ?? 0],
    requested: r?.requested ?? 0,
    trials: r?.trials ?? 0,
  };
}
