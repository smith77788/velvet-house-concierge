import { dbAvailable, ensureSchema, getProfileById, sql } from "./db";
import type { TgUser } from "./telegram-auth";
import { TRUST_STATUSES, type TrustRole, type TrustStatus } from "@/lib/trust-policy";

export type TrustRepresentativeStatus = "pending" | "active" | "revoked";
export type TrustDecisionCode =
  | "manual_review"
  | "insufficient_consent"
  | "profile_not_owned"
  | "policy_concern"
  | "reverification_requested";

export type PublicTrust = {
  status: TrustStatus;
  role: TrustRole | null;
};

export type TrustQueueItem = PublicTrust & {
  profileId: string;
  profileName: string;
  representativeStatus: TrustRepresentativeStatus;
  requestedAt: string;
  representativeTgUserId: number;
};

export type MyTrustClaim = TrustQueueItem & {
  reviewedAt: string | null;
  validUntil: string | null;
};

let schemaReady: Promise<void> | null = null;

export function ensureTrustSchema(): Promise<void> {
  if (!dbAvailable()) return Promise.resolve();
  if (!schemaReady) {
    const s = sql();
    schemaReady = (async () => {
      await ensureSchema();
      await s`
        CREATE TABLE IF NOT EXISTS profile_trust (
          profile_id UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
          status TEXT NOT NULL DEFAULT 'unverified' CHECK (status IN ('unverified','pending','verified','rejected','reverification')),
          subject_role TEXT CHECK (subject_role IN ('owner','agency')),
          reviewed_by_tg_id BIGINT,
          reviewed_at TIMESTAMPTZ,
          valid_until TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS profile_representatives (
          profile_id UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
          tg_user_id BIGINT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('owner','agency')),
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','revoked')),
          consent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          revoked_at TIMESTAMPTZ,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS trust_audit (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          profile_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
          actor_tg_id BIGINT NOT NULL,
          action TEXT NOT NULL CHECK (action IN ('request','review','revoke_consent')),
          from_status TEXT,
          to_status TEXT,
          role TEXT,
          decision_code TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_trust_audit_actor_created ON trust_audit(actor_tg_id, created_at DESC)`;
      await s`CREATE INDEX IF NOT EXISTS idx_trust_queue ON profile_trust(status, updated_at DESC)`;
    })().catch((e) => {
      schemaReady = null;
      throw e;
    });
  }
  return schemaReady;
}

const emptyTrust: PublicTrust = { status: "unverified", role: null };

export async function listPublicTrust(profileIds: string[]): Promise<Map<string, PublicTrust>> {
  const result = new Map<string, PublicTrust>();
  for (const id of profileIds) result.set(id, emptyTrust);
  if (!dbAvailable() || profileIds.length === 0) return result;
  const s = sql();
  await ensureTrustSchema();
  const rows = await s<
    {
      profile_id: string;
      status: TrustStatus;
      subject_role: TrustRole | null;
      valid_until: string | null;
    }[]
  >`
    SELECT profile_id, status, subject_role, valid_until FROM profile_trust WHERE profile_id IN ${s(profileIds)}`;
  for (const row of rows) {
    const expired =
      row.status === "verified" &&
      row.valid_until !== null &&
      new Date(row.valid_until).getTime() <= Date.now();
    result.set(row.profile_id, {
      status: expired ? "reverification" : row.status,
      role: row.subject_role,
    });
  }
  return result;
}

export async function listTrustQueue(): Promise<TrustQueueItem[]> {
  const s = sql();
  await ensureTrustSchema();
  return await s<TrustQueueItem[]>`
    SELECT
      pt.profile_id AS "profileId",
      p.name AS "profileName",
      pt.status,
      pt.subject_role AS role,
      pr.status AS "representativeStatus",
      pr.requested_at AS "requestedAt",
      pr.tg_user_id AS "representativeTgUserId"
    FROM profile_trust pt
    JOIN profiles p ON p.id = pt.profile_id
    JOIN profile_representatives pr ON pr.profile_id = pt.profile_id
    WHERE pt.status = 'pending' AND pr.status = 'pending'
    ORDER BY pr.requested_at ASC
    LIMIT 100`;
}

export async function listMyTrustClaims(tgUserId: number): Promise<MyTrustClaim[]> {
  const s = sql();
  await ensureTrustSchema();
  return await s<MyTrustClaim[]>`
    SELECT
      pt.profile_id AS "profileId",
      p.name AS "profileName",
      pt.status,
      pt.subject_role AS role,
      pr.status AS "representativeStatus",
      pr.requested_at AS "requestedAt",
      pr.tg_user_id AS "representativeTgUserId",
      pt.reviewed_at AS "reviewedAt",
      pt.valid_until AS "validUntil"
    FROM profile_representatives pr
    JOIN profile_trust pt ON pt.profile_id = pr.profile_id
    JOIN profiles p ON p.id = pr.profile_id
    WHERE pr.tg_user_id = ${tgUserId}
    ORDER BY pr.requested_at DESC
    LIMIT 100`;
}

export type TrustRequestResult =
  | { ok: true; status: "pending" | "active" }
  | {
      ok: false;
      reason: "unavailable" | "not_found" | "rate_limited" | "cooldown" | "already_claimed";
    };

/** Create or repeat a claim without ever trusting the caller automatically. */
export async function requestTrustClaim(
  user: TgUser,
  profileId: string,
  role: TrustRole,
): Promise<TrustRequestResult> {
  if (!dbAvailable()) return { ok: false, reason: "unavailable" };
  if (!(await getProfileById(profileId))) return { ok: false, reason: "not_found" };
  const s = sql();
  await ensureTrustSchema();

  const [existing] = await s<
    { tg_user_id: number; status: TrustRepresentativeStatus; requested_at: string }[]
  >`SELECT tg_user_id, status, requested_at FROM profile_representatives WHERE profile_id = ${profileId}`;
  if (existing && existing.tg_user_id !== user.id) return { ok: false, reason: "already_claimed" };
  if (existing?.status === "active") return { ok: true, status: "active" };
  if (existing?.status === "pending") return { ok: true, status: "pending" };
  if (existing && new Date(existing.requested_at).getTime() > Date.now() - 7 * 86400000)
    return { ok: false, reason: "cooldown" };

  const [recent] = await s<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM trust_audit
    WHERE actor_tg_id = ${user.id} AND action = 'request'
      AND created_at > now() - interval '1 hour'`;
  if ((recent?.n ?? 0) >= 5) return { ok: false, reason: "rate_limited" };

  const outcome = await s.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${profileId}, 17))`;
    const [current] = await tx<
      { tg_user_id: number; status: TrustRepresentativeStatus; requested_at: string }[]
    >`SELECT tg_user_id, status, requested_at FROM profile_representatives WHERE profile_id = ${profileId} FOR UPDATE`;
    if (current && current.tg_user_id !== user.id) return "already_claimed" as const;
    if (current?.status === "active") return "active" as const;
    if (current?.status === "pending") return "pending" as const;
    if (current && new Date(current.requested_at).getTime() > Date.now() - 7 * 86400000)
      return "cooldown" as const;
    const [trust] = await tx<{ status: TrustStatus }[]>`
      SELECT status FROM profile_trust WHERE profile_id = ${profileId}`;
    await tx`
      INSERT INTO profile_representatives
        (profile_id, tg_user_id, role, status, consent_at, requested_at, revoked_at, updated_at)
      VALUES (${profileId}, ${user.id}, ${role}, 'pending', now(), now(), NULL, now())
      ON CONFLICT (profile_id) DO UPDATE SET
        tg_user_id = EXCLUDED.tg_user_id,
        role = EXCLUDED.role,
        status = 'pending',
        consent_at = now(),
        requested_at = now(),
        revoked_at = NULL,
        updated_at = now()`;
    await tx`
      INSERT INTO profile_trust (profile_id, status, subject_role, reviewed_by_tg_id, reviewed_at, valid_until, updated_at)
      VALUES (${profileId}, 'pending', ${role}, NULL, NULL, NULL, now())
      ON CONFLICT (profile_id) DO UPDATE SET
        status = 'pending', subject_role = EXCLUDED.subject_role,
        reviewed_by_tg_id = NULL, reviewed_at = NULL, valid_until = NULL, updated_at = now()`;
    await tx`
      INSERT INTO trust_audit (profile_id, actor_tg_id, action, from_status, to_status, role)
      VALUES (${profileId}, ${user.id}, 'request', ${trust?.status ?? "unverified"}, 'pending', ${role})`;
    return "accepted" as const;
  });
  if (outcome === "already_claimed") return { ok: false, reason: outcome };
  if (outcome === "cooldown") return { ok: false, reason: outcome };
  if (outcome === "active" || outcome === "pending") return { ok: true, status: outcome };
  return { ok: true, status: "pending" };
}

export type TrustReviewResult =
  { ok: true; status: TrustStatus } | { ok: false; reason: "not_found" | "not_pending" };

export async function reviewTrustClaim(
  adminTgUserId: number,
  profileId: string,
  decision: Exclude<TrustStatus, "unverified" | "pending">,
  decisionCode: TrustDecisionCode,
): Promise<TrustReviewResult> {
  const s = sql();
  await ensureTrustSchema();
  return await s.begin(async (tx) => {
    const [current] = await tx<
      { status: TrustStatus; role: TrustRole | null; tg_user_id: number }[]
    >`
      SELECT pt.status, pt.subject_role AS role, pr.tg_user_id
      FROM profile_trust pt JOIN profile_representatives pr ON pr.profile_id = pt.profile_id
      WHERE pt.profile_id = ${profileId} LIMIT 1`;
    if (!current) return { ok: false as const, reason: "not_found" as const };
    if (current.status !== "pending") return { ok: false as const, reason: "not_pending" as const };
    await tx`
      UPDATE profile_trust SET status = ${decision}, reviewed_by_tg_id = ${adminTgUserId},
        reviewed_at = now(), valid_until = CASE WHEN ${decision} = 'verified' THEN now() + interval '180 days' ELSE NULL END,
        updated_at = now() WHERE profile_id = ${profileId}`;
    await tx`
      UPDATE profile_representatives SET status = ${decision === "verified" ? "active" : "revoked"},
        revoked_at = CASE WHEN ${decision} = 'verified' THEN NULL ELSE now() END, updated_at = now()
        WHERE profile_id = ${profileId}`;
    await tx`
      INSERT INTO trust_audit (profile_id, actor_tg_id, action, from_status, to_status, role, decision_code)
      VALUES (${profileId}, ${adminTgUserId}, 'review', 'pending', ${decision}, ${current.role}, ${decisionCode})`;
    return { ok: true as const, status: decision };
  });
}

export async function revokeTrustConsent(tgUserId: number, profileId: string): Promise<boolean> {
  const s = sql();
  await ensureTrustSchema();
  return await s.begin(async (tx) => {
    const [current] = await tx<{ status: TrustStatus }[]>`
      SELECT pt.status FROM profile_representatives pr JOIN profile_trust pt ON pt.profile_id = pr.profile_id
      WHERE pr.profile_id = ${profileId} AND pr.tg_user_id = ${tgUserId} LIMIT 1`;
    if (!current) return false;
    await tx`UPDATE profile_representatives SET status = 'revoked', revoked_at = now(), updated_at = now() WHERE profile_id = ${profileId} AND tg_user_id = ${tgUserId}`;
    await tx`UPDATE profile_trust SET status = 'reverification', reviewed_at = NULL, valid_until = NULL, updated_at = now() WHERE profile_id = ${profileId}`;
    await tx`
      INSERT INTO trust_audit (profile_id, actor_tg_id, action, from_status, to_status)
      VALUES (${profileId}, ${tgUserId}, 'revoke_consent', ${current.status}, 'reverification')`;
    return true;
  });
}

export function isTrustStatus(value: string): value is TrustStatus {
  return (TRUST_STATUSES as readonly string[]).includes(value);
}
