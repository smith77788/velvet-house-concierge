import { dbAvailable, sql } from "./db";

// How many profiles' contacts one guest may open per day. Contacts are what a
// member pays for, so they are also what gets harvested: one member opening
// every profile's phone in a row and passing
// the list on. Normal use is a handful of profiles a day; re-opening a profile
// already revealed today costs nothing. Every reveal is kept, so managers can
// see who opened what.

/** Distinct profiles per 24 hours for a member with access. */
export const MEMBER_REVEALS_PER_DAY = 30;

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

export type RevealDecision = { ok: true } | { ok: false; reason: "limit" };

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
    await tx`
      INSERT INTO contact_reveals (tg_user_id, profile_id) VALUES (${userId}, ${profileId})
      ON CONFLICT (tg_user_id, profile_id) DO UPDATE SET revealed_at = now()`;
    return { ok: true };
  });
}
