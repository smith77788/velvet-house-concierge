import { dbAvailable, ensureSchema, sql } from "./db";

// How many profiles' contacts one guest may open per day. Contacts are what a
// member pays for, so they are also what gets harvested: one member opening
// every profile's phone in a row and passing
// the list on. Normal use is a handful of profiles a day; re-opening a profile
// already revealed today costs nothing. Every reveal is kept, so managers can
// see who opened what.

/** Distinct profiles per 24 hours for a member with access. */
export const MEMBER_REVEALS_PER_DAY = 30;
/**
 * Harvesting looks different from choosing: a script or a person copying
 * phones opens profile after profile within minutes. This many new profiles
 * inside BURST_MINUTES pauses new reveals until the window clears.
 */
export const BURST_COUNT = 10;
export const BURST_MINUTES = 10;
/** A slow drip stays under the daily cap; this many in 7 days is flagged too. */
export const WEEK_ALERT = 100;

let _schema: Promise<void> | null = null;

function ensureRevealSchema(): Promise<void> {
  if (!_schema) {
    _schema = (async () => {
      await sql()`
        CREATE TABLE IF NOT EXISTS contact_reveals (
          tg_user_id BIGINT NOT NULL,
          profile_id UUID NOT NULL,
          revealed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (tg_user_id, profile_id)
        )
      `;
      // One heads-up to managers per guest, signal and period (day or week).
      await sql()`
        CREATE TABLE IF NOT EXISTS contact_reveal_alerts (
          tg_user_id BIGINT NOT NULL,
          kind TEXT NOT NULL,
          period TEXT NOT NULL,
          sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (tg_user_id, kind, period)
        )
      `;
      await sql()`
        CREATE INDEX IF NOT EXISTS idx_contact_reveals_user_time
        ON contact_reveals(tg_user_id, revealed_at DESC)`;
    })().catch((e) => {
      _schema = null;
      throw e;
    });
  }
  return _schema;
}

export type RevealDecision = { ok: true } | { ok: false; reason: "limit" | "slow" };

/**
 * Record that this guest opens this profile's contacts, if today's allowance
 * permits. A profile already opened in the last 24 hours is always allowed.
 */
export async function claimContactReveal(
  userId: number,
  profileId: string,
): Promise<RevealDecision> {
  if (!dbAvailable()) return { ok: true };
  await ensureRevealSchema();
  return await sql().begin(async (tx): Promise<RevealDecision> => {
    // Two quick taps on different profiles must not both slip under the cap.
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`contact-reveal:${userId}`}, 0))`;
    const [seen] = await tx`
      SELECT 1 FROM contact_reveals
      WHERE tg_user_id = ${userId} AND profile_id = ${profileId}
        AND revealed_at > now() - interval '24 hours'`;
    if (seen) return { ok: true };
    const [{ n }] = await tx<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM contact_reveals
      WHERE tg_user_id = ${userId} AND revealed_at > now() - interval '24 hours'`;
    if (n >= MEMBER_REVEALS_PER_DAY) return { ok: false, reason: "limit" };
    const [{ burst }] = await tx<{ burst: number }[]>`
      SELECT COUNT(*)::int AS burst FROM contact_reveals
      WHERE tg_user_id = ${userId}
        AND revealed_at > now() - make_interval(mins => ${BURST_MINUTES})`;
    if (burst >= BURST_COUNT) return { ok: false, reason: "slow" };
    await tx`
      INSERT INTO contact_reveals (tg_user_id, profile_id) VALUES (${userId}, ${profileId})
      ON CONFLICT (tg_user_id, profile_id) DO UPDATE SET revealed_at = now()`;
    return { ok: true };
  });
}

export type RevealAlertKind = "slow" | "limit" | "week";

/** What managers see about one guest's reveals, for the alert card. */
export type RevealPicture = {
  hour: number;
  day: number;
  week: number;
  cities: number;
  requests: number;
};

export async function revealPicture(userId: number): Promise<RevealPicture> {
  await ensureSchema();
  await ensureRevealSchema();
  const [r] = await sql()<RevealPicture[]>`
    SELECT
      COUNT(*) FILTER (WHERE r.revealed_at > now() - interval '1 hour')::int AS hour,
      COUNT(*) FILTER (WHERE r.revealed_at > now() - interval '24 hours')::int AS day,
      COUNT(*)::int AS week,
      COUNT(DISTINCT p.city_slug)::int AS cities,
      (SELECT COUNT(*)::int FROM leads l WHERE l.tg_user_id = ${userId}) AS requests
    FROM contact_reveals r
    LEFT JOIN profiles p ON p.id = r.profile_id
    WHERE r.tg_user_id = ${userId} AND r.revealed_at > now() - interval '7 days'`;
  return r;
}

/** The alert managers should get now for this guest, claimed so it goes once per period. */
export async function claimRevealAlert(
  userId: number,
  decision: RevealDecision,
  now = new Date(),
): Promise<{ kind: RevealAlertKind; picture: RevealPicture } | null> {
  if (!dbAvailable()) return null;
  await ensureRevealSchema();
  const picture = await revealPicture(userId);
  const kind: RevealAlertKind | null = !decision.ok
    ? decision.reason
    : picture.week >= WEEK_ALERT
      ? "week"
      : null;
  if (!kind) return null;
  const day = now.toISOString().slice(0, 10);
  // A week alert is keyed by the 7-day window it was raised in.
  const period = kind === "week" ? `w${Math.floor(now.getTime() / (7 * 86_400_000))}` : day;
  const claimed = await sql()`
    INSERT INTO contact_reveal_alerts (tg_user_id, kind, period) VALUES (${userId}, ${kind}, ${period})
    ON CONFLICT DO NOTHING RETURNING tg_user_id`;
  return claimed.length ? { kind, picture } : null;
}

/** The managers' card: what happened, how it looks, and what they can do. */
export function revealAlertText(
  who: { id: number; username?: string | null },
  kind: RevealAlertKind,
  p: RevealPicture,
  esc: (s: string) => string,
): string {
  const name = `<code>${who.id}</code>${who.username ? ` (@${esc(who.username)})` : ""}`;
  const head =
    kind === "slow"
      ? `🚨 Гость ${name} открыл контакты ${BURST_COUNT}+ анкет за ${BURST_MINUTES} минут. Новые контакты ему временно закрыты.`
      : kind === "limit"
        ? `👁 Гость ${name} за сутки открыл контакты ${MEMBER_REVEALS_PER_DAY} анкет и упёрся в лимит.`
        : `👁 Гость ${name} за неделю открыл контакты ${p.week} анкет.`;
  return [
    head,
    "",
    `За час: ${p.hour} · за сутки: ${p.day} · за 7 дней: ${p.week} (городов: ${p.cities})`,
    p.requests
      ? `Заявок от него: ${p.requests}.`
      : "Заявок от него не было ни одной, это похоже на сбор контактов моделей.",
    "",
    `Если это сбор базы: /ban ${who.id}`,
  ].join("\n");
}
