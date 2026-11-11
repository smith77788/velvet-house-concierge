import { dbAvailable, ensureSchema, getProfileById, sql } from "./db";
import type { TgUser } from "./telegram-auth";
import {
  ensureListingSchema,
  getListing,
  partnerKind,
  type ListingRow,
  type ReportReason,
} from "./listings";
import { ensureComplianceSchema } from "./compliance";
import {
  canRequestTrustClaim,
  canTransitionTrustState,
  effectiveTrustState,
  publicStatusForState,
  stateForReview,
  type TrustRole,
  type TrustState,
  type TrustStatus,
} from "@/lib/trust-policy";

export type TrustRepresentativeStatus = "pending" | "active" | "revoked";
export type TrustDecisionCode =
  | "manual_review"
  | "insufficient_consent"
  | "profile_not_owned"
  | "policy_concern"
  | "reverification_requested"
  | "identity_mismatch"
  | "consent_withdrawn"
  | "report_action"
  | "appeal_review"
  | "expired_review"
  | "profile_changed";

export type TrustReportReason =
  "impersonation" | "no_consent" | "misrepresentation" | "safety_concern" | "other";
export type TrustReportStatus = "open" | "dismissed" | "actioned";

/** A guest verification is deliberately separate from a model/profile claim. */
export type GuestVerificationMethod =
  "telegram_account" | "video_presence" | "document_seen" | "in_person";
export type GuestVerificationStatus = "pending" | "verified" | "rejected" | "reverification";
export type GuestVerification = {
  tgUserId: number;
  status: GuestVerificationStatus;
  method: GuestVerificationMethod | null;
  requestedAt: string;
  checkedAt: string | null;
  validUntil: string | null;
};
export type GuestVerificationBadge = {
  status: "verified" | "pending" | "expired" | "revoked" | "unverified";
  checkedAt: string | null;
  expiresAt: string | null;
  reviewerRole: "trust_team" | null;
  disclaimer: "review_signal_only";
};

export type PublicTrust = {
  status: TrustStatus;
  role: TrustRole | null;
  state?: TrustState | null;
  /** Public review metadata only; never includes reviewer or claimant identity. */
  reviewedAt?: string | null;
  validUntil?: string | null;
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
  /** City and age tell apart profiles with the same name in the owner's list. */
  profileCity: string;
  profileAge: number | null;
};

export type TrustReport = {
  id: string;
  profileId: string;
  profileName: string;
  reason: TrustReportReason;
  status: TrustReportStatus;
  createdAt: string;
  expiresAt: string;
};

let schemaReady: Promise<void> | null = null;

/**
 * Re-create a CHECK constraint in one transaction, so two instances booting
 * together cannot leave a table without it or fail on "already exists".
 */
async function replaceCheck(s: ReturnType<typeof sql>, drop: string, add: string): Promise<void> {
  await s.begin(async (tx) => {
    await tx.unsafe(drop);
    await tx.unsafe(add);
  });
}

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
          state TEXT CHECK (state IN ('individual_model','verified_agency','agency_manager','pending_review','suspended','blocked')),
          subject_role TEXT CHECK (subject_role IN ('owner','agency','manager')),
          reviewed_by_tg_id BIGINT,
          reviewed_at TIMESTAMPTZ,
          valid_until TIMESTAMPTZ,
          state_updated_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS profile_representatives (
          profile_id UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
          tg_user_id BIGINT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('owner','agency','manager')),
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','revoked')),
          consent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          consent_scope TEXT NOT NULL DEFAULT 'profile_representation',
          consent_version TEXT NOT NULL DEFAULT 'trust-v1',
          consent_expires_at TIMESTAMPTZ,
          consent_withdrawn_at TIMESTAMPTZ,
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
          action TEXT NOT NULL CHECK (action IN ('request','review','revoke_consent','report','moderate')),
          from_status TEXT,
          to_status TEXT,
          role TEXT,
          decision_code TEXT,
          from_state TEXT,
          to_state TEXT,
          correlation_id UUID,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS trust_reports (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          reporter_tg_id BIGINT NOT NULL,
          reason TEXT NOT NULL CHECK (reason IN ('impersonation','no_consent','misrepresentation','safety_concern','other')),
          status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','dismissed','actioned')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '180 days',
          resolved_at TIMESTAMPTZ,
          resolved_by_tg_id BIGINT
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS guest_verification (
          tg_user_id BIGINT PRIMARY KEY,
          status TEXT NOT NULL DEFAULT 'pending'
            CHECK (status IN ('pending','verified','rejected','reverification')),
          method TEXT CHECK (method IN ('telegram_account','video_presence','document_seen','in_person')),
          requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          checked_at TIMESTAMPTZ,
          valid_until TIMESTAMPTZ,
          reviewed_by_tg_id BIGINT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS guest_verification_audit (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          tg_user_id BIGINT NOT NULL,
          actor_tg_id BIGINT NOT NULL,
          action TEXT NOT NULL CHECK (action IN ('request','review','revoke')),
          from_status TEXT,
          to_status TEXT NOT NULL,
          method TEXT,
          decision_code TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`ALTER TABLE profile_trust ADD COLUMN IF NOT EXISTS state TEXT`;
      await s`ALTER TABLE profile_trust ADD COLUMN IF NOT EXISTS state_updated_at TIMESTAMPTZ`;
      await s`ALTER TABLE profile_representatives ADD COLUMN IF NOT EXISTS consent_scope TEXT NOT NULL DEFAULT 'profile_representation'`;
      await s`ALTER TABLE profile_representatives ADD COLUMN IF NOT EXISTS consent_version TEXT NOT NULL DEFAULT 'trust-v1'`;
      await s`ALTER TABLE profile_representatives ADD COLUMN IF NOT EXISTS consent_expires_at TIMESTAMPTZ`;
      await s`ALTER TABLE profile_representatives ADD COLUMN IF NOT EXISTS consent_withdrawn_at TIMESTAMPTZ`;
      await s`ALTER TABLE trust_audit ADD COLUMN IF NOT EXISTS from_state TEXT`;
      await s`ALTER TABLE trust_audit ADD COLUMN IF NOT EXISTS to_state TEXT`;
      await s`ALTER TABLE trust_audit ADD COLUMN IF NOT EXISTS correlation_id UUID`;
      await replaceCheck(
        s,
        `ALTER TABLE profile_trust DROP CONSTRAINT IF EXISTS profile_trust_subject_role_check`,
        `ALTER TABLE profile_trust ADD CONSTRAINT profile_trust_subject_role_check CHECK (subject_role IN ('owner','agency','manager'))`,
      );
      await replaceCheck(
        s,
        `ALTER TABLE profile_trust DROP CONSTRAINT IF EXISTS profile_trust_state_check`,
        `ALTER TABLE profile_trust ADD CONSTRAINT profile_trust_state_check CHECK (state IN ('individual_model','verified_agency','agency_manager','pending_review','suspended','blocked') OR state IS NULL)`,
      );
      await replaceCheck(
        s,
        `ALTER TABLE profile_representatives DROP CONSTRAINT IF EXISTS profile_representatives_role_check`,
        `ALTER TABLE profile_representatives ADD CONSTRAINT profile_representatives_role_check CHECK (role IN ('owner','agency','manager'))`,
      );
      await replaceCheck(
        s,
        `ALTER TABLE trust_audit DROP CONSTRAINT IF EXISTS trust_audit_action_check`,
        `ALTER TABLE trust_audit ADD CONSTRAINT trust_audit_action_check CHECK (action IN ('request','review','revoke_consent','report','moderate'))`,
      );
      await s`
        UPDATE profile_trust
        SET state = CASE
          WHEN status = 'verified' AND subject_role = 'owner' THEN 'individual_model'
          WHEN status = 'verified' AND subject_role = 'agency' THEN 'verified_agency'
          WHEN status = 'pending' OR status = 'reverification' THEN 'pending_review'
          WHEN status = 'rejected' THEN 'blocked'
          ELSE state
        END,
        state_updated_at = COALESCE(state_updated_at, updated_at)
        WHERE state IS NULL`;
      await s`CREATE INDEX IF NOT EXISTS idx_trust_audit_actor_created ON trust_audit(actor_tg_id, created_at DESC)`;
      await s`CREATE INDEX IF NOT EXISTS idx_trust_queue ON profile_trust(status, updated_at DESC)`;
      await s`CREATE INDEX IF NOT EXISTS idx_trust_reports_open ON trust_reports(status, created_at DESC)`;
      await s`CREATE INDEX IF NOT EXISTS idx_trust_reports_expiry ON trust_reports(expires_at)`;
      await s`CREATE INDEX IF NOT EXISTS idx_guest_verification_queue
        ON guest_verification(status, requested_at)`;
      await s`
        CREATE OR REPLACE FUNCTION trust_apply_reverification(target_profile_id UUID, reason_code TEXT)
        RETURNS VOID LANGUAGE plpgsql AS $$
        DECLARE current_trust RECORD;
        BEGIN
          SELECT status, state, subject_role INTO current_trust
          FROM profile_trust WHERE profile_id = target_profile_id FOR UPDATE;
          IF NOT FOUND THEN RETURN; END IF;
          UPDATE profile_representatives
          SET status = 'revoked', revoked_at = COALESCE(revoked_at, now()),
              consent_withdrawn_at = COALESCE(consent_withdrawn_at, now()), updated_at = now()
          WHERE profile_id = target_profile_id AND status = 'active';
          UPDATE profile_trust
          SET status = 'reverification', state = 'pending_review', state_updated_at = now(),
              reviewed_at = NULL, valid_until = NULL, updated_at = now()
          WHERE profile_id = target_profile_id;
          INSERT INTO trust_audit
            (profile_id, actor_tg_id, action, from_status, to_status, role, decision_code, from_state, to_state)
          VALUES
            (target_profile_id, 0, 'review', current_trust.status, 'reverification', current_trust.subject_role,
             reason_code, current_trust.state, 'pending_review');
        END $$`;
      await s`
        CREATE OR REPLACE FUNCTION trust_reverify_profile_change()
        RETURNS TRIGGER LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.name IS DISTINCT FROM OLD.name OR NEW.age IS DISTINCT FROM OLD.age
             OR NEW.city_slug IS DISTINCT FROM OLD.city_slug OR NEW.languages IS DISTINCT FROM OLD.languages
             OR NEW.short_intro IS DISTINCT FROM OLD.short_intro OR NEW.bio IS DISTINCT FROM OLD.bio THEN
            PERFORM trust_apply_reverification(NEW.id, 'profile_changed');
          END IF;
          RETURN NEW;
        END $$`;
      await s`
      CREATE OR REPLACE FUNCTION trust_reverify_photo_change()
        RETURNS TRIGGER LANGUAGE plpgsql AS $$
        BEGIN
          -- A photo a manager approved from the model's cabinet was reviewed
          -- just now: it keeps the verification (see studio.ts).
          IF COALESCE(current_setting('trust.skip_reverify', true), '') = 'on' THEN
            IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
            RETURN NEW;
          END IF;
          PERFORM trust_apply_reverification(CASE WHEN TG_OP = 'DELETE' THEN OLD.profile_id ELSE NEW.profile_id END, 'profile_changed');
          IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
          RETURN NEW;
        END $$`;
      await s`DROP TRIGGER IF EXISTS trust_profile_change ON profiles`;
      await s`CREATE TRIGGER trust_profile_change AFTER UPDATE ON profiles FOR EACH ROW EXECUTE FUNCTION trust_reverify_profile_change()`;
      await s`DROP TRIGGER IF EXISTS trust_photo_change ON photos`;
      await s`CREATE TRIGGER trust_photo_change AFTER INSERT OR UPDATE OR DELETE ON photos FOR EACH ROW EXECUTE FUNCTION trust_reverify_photo_change()`;
    })().catch((e) => {
      schemaReady = null;
      throw e;
    });
  }
  return schemaReady;
}

const GUEST_VERIFICATION_DAYS = 180;

function guestBadge(row: GuestVerification | null, now = Date.now()): GuestVerificationBadge {
  if (!row) {
    return {
      status: "unverified",
      checkedAt: null,
      expiresAt: null,
      reviewerRole: null,
      disclaimer: "review_signal_only",
    };
  }
  if (row.status === "reverification" || row.status === "rejected") {
    return {
      status: "revoked",
      checkedAt: row.checkedAt,
      expiresAt: row.validUntil,
      reviewerRole: null,
      disclaimer: "review_signal_only",
    };
  }
  if (row.status === "pending") {
    return {
      status: "pending",
      checkedAt: row.checkedAt,
      expiresAt: row.validUntil,
      reviewerRole: null,
      disclaimer: "review_signal_only",
    };
  }
  if (!row.checkedAt || !row.validUntil || new Date(row.validUntil).getTime() <= now) {
    return {
      status: "expired",
      checkedAt: row.checkedAt,
      expiresAt: row.validUntil,
      reviewerRole: null,
      disclaimer: "review_signal_only",
    };
  }
  return {
    status: "verified",
    checkedAt: row.checkedAt,
    expiresAt: row.validUntil,
    reviewerRole: "trust_team",
    disclaimer: "review_signal_only",
  };
}

function mapGuestRow(row: {
  tg_user_id: string | number;
  status: GuestVerificationStatus;
  method: GuestVerificationMethod | null;
  requested_at: Date | string;
  checked_at: Date | string | null;
  valid_until: Date | string | null;
}): GuestVerification {
  return {
    tgUserId: Number(row.tg_user_id),
    status: row.status,
    method: row.method,
    requestedAt: new Date(row.requested_at).toISOString(),
    checkedAt: row.checked_at ? new Date(row.checked_at).toISOString() : null,
    validUntil: row.valid_until ? new Date(row.valid_until).toISOString() : null,
  };
}

/** Enters a guest into the same explicit review queue as model claims. */
export async function requestGuestVerification(
  tgUserId: number,
): Promise<{ ok: true; status: "pending" | "verified" } | { ok: false; reason: "unavailable" }> {
  if (!dbAvailable()) return { ok: false, reason: "unavailable" };
  const s = sql();
  await ensureTrustSchema();
  return s.begin(async (tx) => {
    const [current] = await tx<
      {
        status: GuestVerificationStatus;
        checked_at: Date | null;
        valid_until: Date | null;
      }[]
    >`
      SELECT status, checked_at, valid_until FROM guest_verification
      WHERE tg_user_id = ${tgUserId} FOR UPDATE`;
    if (current?.status === "verified" && current.valid_until && current.valid_until > new Date())
      return { ok: true as const, status: "verified" as const };
    await tx`
      INSERT INTO guest_verification
        (tg_user_id, status, method, requested_at, checked_at, valid_until, reviewed_by_tg_id, updated_at)
      VALUES (${tgUserId}, 'pending', NULL, now(), NULL, NULL, NULL, now())
      ON CONFLICT (tg_user_id) DO UPDATE SET status = 'pending', method = NULL,
        requested_at = now(), checked_at = NULL, valid_until = NULL,
        reviewed_by_tg_id = NULL, updated_at = now()`;
    await tx`
      INSERT INTO guest_verification_audit
        (tg_user_id, actor_tg_id, action, from_status, to_status, decision_code)
      VALUES (${tgUserId}, ${tgUserId}, 'request', ${current?.status ?? null}, 'pending', 'manual_review')`;
    return { ok: true as const, status: "pending" as const };
  });
}

export async function getGuestVerificationBadge(
  tgUserId: number,
  now = new Date(),
): Promise<GuestVerificationBadge> {
  if (!dbAvailable()) return guestBadge(null, now.getTime());
  await ensureTrustSchema();
  const [row] = await sql()<
    {
      tg_user_id: string | number;
      status: GuestVerificationStatus;
      method: GuestVerificationMethod | null;
      requested_at: Date | string;
      checked_at: Date | string | null;
      valid_until: Date | string | null;
    }[]
  >`
    SELECT tg_user_id, status, method, requested_at, checked_at, valid_until
    FROM guest_verification WHERE tg_user_id = ${tgUserId}`;
  return guestBadge(row ? mapGuestRow(row) : null, now.getTime());
}

export async function listGuestVerificationQueue(limit = 100): Promise<GuestVerification[]> {
  if (!dbAvailable()) return [];
  await ensureTrustSchema();
  const rows = await sql()<
    {
      tg_user_id: string | number;
      status: GuestVerificationStatus;
      method: GuestVerificationMethod | null;
      requested_at: Date | string;
      checked_at: Date | string | null;
      valid_until: Date | string | null;
    }[]
  >`
    SELECT tg_user_id, status, method, requested_at, checked_at, valid_until
    FROM guest_verification WHERE status IN ('pending','reverification')
    ORDER BY requested_at ASC LIMIT ${limit}`;
  return rows.map(mapGuestRow);
}

export async function reviewGuestVerification(
  adminTgUserId: number,
  guestTgUserId: number,
  decision: "verified" | "rejected" | "reverification",
  method: GuestVerificationMethod | null,
  decisionCode: TrustDecisionCode,
): Promise<
  | { ok: true; status: GuestVerificationStatus }
  | { ok: false; reason: "not_found" | "not_pending" | "method_required" }
> {
  const s = sql();
  await ensureTrustSchema();
  return s.begin(async (tx) => {
    const [current] = await tx<
      {
        status: GuestVerificationStatus;
        method: GuestVerificationMethod | null;
      }[]
    >`
      SELECT status, method FROM guest_verification
      WHERE tg_user_id = ${guestTgUserId} FOR UPDATE`;
    if (!current) return { ok: false as const, reason: "not_found" as const };
    if (current.status !== "pending" && current.status !== "reverification")
      return { ok: false as const, reason: "not_pending" as const };
    if (decision === "verified" && !method)
      return { ok: false as const, reason: "method_required" as const };
    const checkedAt = decision === "verified" ? new Date() : null;
    const validUntil =
      decision === "verified" ? new Date(Date.now() + GUEST_VERIFICATION_DAYS * 86_400_000) : null;
    await tx`
      UPDATE guest_verification
      SET status = ${decision}, method = ${decision === "verified" ? method : null},
        checked_at = ${checkedAt}, valid_until = ${validUntil},
        reviewed_by_tg_id = ${adminTgUserId}, updated_at = now()
      WHERE tg_user_id = ${guestTgUserId}`;
    await tx`
      INSERT INTO guest_verification_audit
        (tg_user_id, actor_tg_id, action, from_status, to_status, method, decision_code)
      VALUES (${guestTgUserId}, ${adminTgUserId}, 'review', ${current.status}, ${decision},
        ${decision === "verified" ? method : null}, ${decisionCode})`;
    return { ok: true as const, status: decision };
  });
}

const emptyTrust: PublicTrust = { status: "unverified", role: null, state: null };

function stateFromStored(
  status: TrustStatus,
  role: TrustRole | null,
  state: TrustState | null,
): TrustState | null {
  return (
    state ??
    (status === "verified"
      ? role === "owner"
        ? "individual_model"
        : role === "agency"
          ? "verified_agency"
          : role === "manager"
            ? "agency_manager"
            : null
      : status === "pending" || status === "reverification"
        ? "pending_review"
        : status === "rejected"
          ? "blocked"
          : null)
  );
}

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
      reviewed_at: string | null;
      valid_until: string | null;
      state: TrustState | null;
      representative_status: TrustRepresentativeStatus | null;
      consent_withdrawn_at: string | null;
      revoked_at: string | null;
      consent_expires_at: string | null;
    }[]
  >`
    SELECT pt.profile_id, pt.status, pt.subject_role, pt.reviewed_at, pt.valid_until, pt.state,
      pr.status AS representative_status, pr.consent_withdrawn_at, pr.revoked_at, pr.consent_expires_at
    FROM profile_trust pt LEFT JOIN profile_representatives pr ON pr.profile_id = pt.profile_id
    WHERE pt.profile_id IN ${s(profileIds)}`;
  for (const row of rows) {
    const state = effectiveTrustState({
      state: stateFromStored(row.status, row.subject_role, row.state),
      consentActive:
        row.representative_status === "active" &&
        !row.consent_withdrawn_at &&
        !row.revoked_at &&
        (!row.consent_expires_at || new Date(row.consent_expires_at).getTime() > Date.now()),
      validUntil: row.valid_until,
    });
    result.set(row.profile_id, {
      status: publicStatusForState(state),
      role: row.subject_role,
      state,
      // Dates are evidence only while the reviewed state remains effective.
      reviewedAt:
        state && state !== "pending_review" && state !== "blocked" && state !== "suspended"
          ? row.reviewed_at
          : null,
      validUntil:
        state && state !== "pending_review" && state !== "blocked" && state !== "suspended"
          ? row.valid_until
          : null,
    });
  }
  return result;
}

export async function listTrustQueue(): Promise<TrustQueueItem[]> {
  const s = sql();
  await ensureTrustSchema();
  return await s<TrustQueueItem[]>`
    SELECT pt.profile_id AS "profileId", p.name AS "profileName", pt.status, pt.state,
      pt.subject_role AS role, pr.status AS "representativeStatus",
      pr.requested_at AS "requestedAt", pr.tg_user_id AS "representativeTgUserId"
    FROM profile_trust pt JOIN profiles p ON p.id = pt.profile_id
      JOIN profile_representatives pr ON pr.profile_id = pt.profile_id
    WHERE (pt.status = 'pending' OR pt.state = 'pending_review') AND pr.status = 'pending'
    ORDER BY pr.requested_at ASC LIMIT 100`;
}

export async function listMyTrustClaims(tgUserId: number): Promise<MyTrustClaim[]> {
  const s = sql();
  await ensureTrustSchema();
  return await s<MyTrustClaim[]>`
    SELECT pt.profile_id AS "profileId", p.name AS "profileName", pt.status, pt.state,
      pt.subject_role AS role, pr.status AS "representativeStatus",
      pr.requested_at AS "requestedAt", pr.tg_user_id AS "representativeTgUserId",
      pt.reviewed_at AS "reviewedAt", pt.valid_until AS "validUntil",
      p.city_slug AS "profileCity", p.age AS "profileAge"
    FROM profile_representatives pr JOIN profile_trust pt ON pt.profile_id = pr.profile_id
      JOIN profiles p ON p.id = pr.profile_id
    WHERE pr.tg_user_id = ${tgUserId} ORDER BY pr.requested_at DESC LIMIT 300`;
}

/**
 * Roles a Telegram account may claim for a profile. Only the placement's own
 * side can ask: the model who consented (or placed it herself) as the owner,
 * the placing agency as agency or manager. Anyone else gets nothing, so a
 * stranger cannot squat on a profile and lock its real owner out.
 */
export function claimableRoles(
  listing: Pick<ListingRow, "owner_tg_id" | "owner_kind" | "model_tg_id"> | null,
  tgUserId: number,
): TrustRole[] {
  if (!listing) return [];
  if (listing.model_tg_id === tgUserId) return ["owner"];
  if (listing.owner_tg_id !== tgUserId) return [];
  return partnerKind(listing.owner_kind) === "agency" ? ["agency", "manager"] : ["owner"];
}

export type MyTrustProfile = {
  profileId: string;
  profileName: string;
  profileCity: string;
  profileAge: number | null;
  roles: TrustRole[];
};

/** The caller's own placements that can carry a trust claim. */
export async function listMyTrustProfiles(tgUserId: number): Promise<MyTrustProfile[]> {
  const s = sql();
  await ensureListingSchema();
  const rows = await s<
    {
      id: string;
      name: string;
      city_slug: string;
      age: number | null;
      owner_tg_id: string | null;
      owner_kind: ListingRow["owner_kind"];
      model_tg_id: string | null;
    }[]
  >`
    SELECT id, name, city_slug, age, owner_tg_id, owner_kind, model_tg_id FROM profiles
    WHERE (owner_tg_id = ${tgUserId} OR model_tg_id = ${tgUserId})
      AND moderation IS DISTINCT FROM 'withdrawn' AND moderation IS DISTINCT FROM 'rejected'
    ORDER BY created_at DESC LIMIT 300`;
  return rows
    .map((r) => ({
      profileId: r.id,
      profileName: r.name,
      profileCity: r.city_slug,
      profileAge: r.age,
      roles: claimableRoles(
        {
          owner_tg_id: r.owner_tg_id == null ? null : Number(r.owner_tg_id),
          owner_kind: r.owner_kind,
          model_tg_id: r.model_tg_id == null ? null : Number(r.model_tg_id),
        },
        tgUserId,
      ),
    }))
    .filter((r) => r.roles.length > 0);
}

export type TrustRequestResult =
  | { ok: true; status: "pending" | "active" }
  | {
      ok: false;
      reason:
        "unavailable" | "not_found" | "underage" | "rate_limited" | "cooldown" | "already_claimed";
    };

export async function requestTrustClaim(
  user: TgUser,
  profileId: string,
  requestedRole?: TrustRole,
): Promise<TrustRequestResult> {
  if (!dbAvailable()) return { ok: false, reason: "unavailable" };
  const profile = await getProfileById(profileId);
  if (!profile) return { ok: false, reason: "not_found" };
  // Same answer for "no such profile" and "not yours": the RPC is public and
  // must not confirm which ids exist.
  const roles = claimableRoles(await getListing(profileId), user.id);
  const role = requestedRole ?? roles[0];
  if (!role || !roles.includes(role)) return { ok: false, reason: "not_found" };
  if (
    !canRequestTrustClaim({
      age: profile.age,
      actorTgUserId: user.id,
      existingClaimantTgUserId: null,
    })
  )
    return { ok: false, reason: "underage" };
  const s = sql();
  await ensureTrustSchema();
  const [existing] = await s<
    { tg_user_id: string | number; status: TrustRepresentativeStatus; requested_at: string }[]
  >`
    SELECT tg_user_id, status, requested_at FROM profile_representatives WHERE profile_id = ${profileId}`;
  if (existing && Number(existing.tg_user_id) !== user.id)
    return { ok: false, reason: "already_claimed" };
  if (existing?.status === "active") return { ok: true, status: "active" };
  if (existing?.status === "pending") return { ok: true, status: "pending" };
  if (existing && new Date(existing.requested_at).getTime() > Date.now() - 7 * 86400000)
    return { ok: false, reason: "cooldown" };
  const [recent] = await s<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM trust_audit WHERE actor_tg_id = ${user.id}
      AND action = 'request' AND created_at > now() - interval '1 hour'`;
  if ((recent?.n ?? 0) >= 5) return { ok: false, reason: "rate_limited" };
  const outcome = await s.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${profileId}, 17))`;
    const [current] = await tx<
      { tg_user_id: string | number; status: TrustRepresentativeStatus; requested_at: string }[]
    >`
      SELECT tg_user_id, status, requested_at FROM profile_representatives WHERE profile_id = ${profileId} FOR UPDATE`;
    if (current && Number(current.tg_user_id) !== user.id) return "already_claimed" as const;
    if (current?.status === "active") return "active" as const;
    if (current?.status === "pending") return "pending" as const;
    if (current && new Date(current.requested_at).getTime() > Date.now() - 7 * 86400000)
      return "cooldown" as const;
    const [trust] = await tx<{ status: TrustStatus; state: TrustState | null }[]>`
      SELECT status, state FROM profile_trust WHERE profile_id = ${profileId}`;
    const fromState = stateFromStored(trust?.status ?? "unverified", null, trust?.state ?? null);
    if (!canTransitionTrustState(fromState, "pending_review")) return "blocked" as const;
    await tx`
      INSERT INTO profile_representatives
        (profile_id, tg_user_id, role, status, consent_at, consent_scope, consent_version,
         consent_expires_at, consent_withdrawn_at, requested_at, revoked_at, updated_at)
      VALUES (${profileId}, ${user.id}, ${role}, 'pending', now(), 'profile_representation',
        'trust-v1', now() + interval '180 days', NULL, now(), NULL, now())
      ON CONFLICT (profile_id) DO UPDATE SET tg_user_id = EXCLUDED.tg_user_id, role = EXCLUDED.role,
        status = 'pending', consent_at = now(), consent_scope = 'profile_representation',
        consent_version = 'trust-v1', consent_expires_at = now() + interval '180 days',
        consent_withdrawn_at = NULL, requested_at = now(), revoked_at = NULL, updated_at = now()`;
    await tx`
      INSERT INTO profile_trust (profile_id, status, state, subject_role, reviewed_by_tg_id, reviewed_at, valid_until, state_updated_at, updated_at)
      VALUES (${profileId}, 'pending', 'pending_review', ${role}, NULL, NULL, NULL, now(), now())
      ON CONFLICT (profile_id) DO UPDATE SET status = 'pending', state = 'pending_review',
        subject_role = EXCLUDED.subject_role, state_updated_at = now(), reviewed_by_tg_id = NULL,
        reviewed_at = NULL, valid_until = NULL, updated_at = now()`;
    await tx`
      INSERT INTO trust_audit (profile_id, actor_tg_id, action, from_status, to_status, role, from_state, to_state)
      VALUES (${profileId}, ${user.id}, 'request', ${trust?.status ?? "unverified"}, 'pending', ${role}, ${fromState}, 'pending_review')`;
    return "accepted" as const;
  });
  if (outcome === "already_claimed") return { ok: false, reason: "already_claimed" };
  if (outcome === "cooldown") return { ok: false, reason: "cooldown" };
  if (outcome === "blocked") return { ok: false, reason: "already_claimed" };
  if (outcome === "active" || outcome === "pending") return { ok: true, status: outcome };
  return { ok: true, status: "pending" };
}

export type TrustReviewResult =
  | { ok: true; status: TrustStatus }
  | { ok: false; reason: "not_found" | "not_pending" | "evidence_missing" };

export async function reviewTrustClaim(
  adminTgUserId: number,
  profileId: string,
  decision: Exclude<TrustStatus, "unverified" | "pending">,
  decisionCode: TrustDecisionCode,
): Promise<TrustReviewResult> {
  const s = sql();
  await ensureTrustSchema();
  await ensureComplianceSchema();
  return await s.begin(async (tx) => {
    const [current] = await tx<
      {
        status: TrustStatus;
        state: TrustState | null;
        role: TrustRole | null;
        representative_status: TrustRepresentativeStatus;
        age_checked_at: Date | null;
        age_expires_at: Date | null;
        age_revoked_at: Date | null;
        consent_at: Date | null;
        consent_expires_at: Date | null;
        consent_revoked_at: Date | null;
      }[]
    >`
      SELECT pt.status, pt.state, pt.subject_role AS role, pr.status AS representative_status,
        c.age_checked_at, c.age_expires_at, c.age_revoked_at,
        c.consent_at, c.consent_expires_at, c.consent_revoked_at
      FROM profile_trust pt JOIN profile_representatives pr ON pr.profile_id = pt.profile_id
        LEFT JOIN profile_compliance c ON c.profile_id = pt.profile_id
      WHERE pt.profile_id = ${profileId} LIMIT 1 FOR UPDATE OF pt, pr`;
    if (!current) return { ok: false as const, reason: "not_found" as const };
    if (
      (current.status !== "pending" && current.state !== "pending_review") ||
      current.representative_status !== "pending"
    )
      return { ok: false as const, reason: "not_pending" as const };
    if (decision === "verified") {
      const now = Date.now();
      const fresh = (value: Date | null) => value && new Date(value).getTime() > now;
      const ageConfirmed =
        !!current.age_checked_at && !current.age_revoked_at && !!fresh(current.age_expires_at);
      const consentConfirmed =
        !!current.consent_at && !current.consent_revoked_at && !!fresh(current.consent_expires_at);
      // A Telegram account and a manager decision are not proof of adulthood
      // or publication consent. Both durable, current evidence records are
      // required before a relationship can receive a public badge.
      if (!ageConfirmed || !consentConfirmed)
        return { ok: false as const, reason: "evidence_missing" as const };
    }
    const targetState = stateForReview(current.role ?? "owner", decision);
    if (!canTransitionTrustState(current.state, targetState))
      return { ok: false as const, reason: "not_pending" as const };
    await tx`
      UPDATE profile_trust SET status = ${decision}, state = ${targetState}, state_updated_at = now(),
        reviewed_by_tg_id = ${adminTgUserId}, reviewed_at = now(),
        valid_until = CASE WHEN ${decision} = 'verified' THEN now() + interval '180 days' ELSE NULL END,
        updated_at = now() WHERE profile_id = ${profileId}`;
    await tx`UPDATE profile_representatives SET status = ${decision === "verified" ? "active" : "revoked"},
      revoked_at = CASE WHEN ${decision} = 'verified' THEN NULL ELSE now() END, updated_at = now()
      WHERE profile_id = ${profileId}`;
    await tx`
      INSERT INTO trust_audit (profile_id, actor_tg_id, action, from_status, to_status, role, decision_code, from_state, to_state)
      VALUES (${profileId}, ${adminTgUserId}, 'review', ${current.status}, ${decision}, ${current.role}, ${decisionCode}, ${current.state}, ${targetState})`;
    return { ok: true as const, status: decision };
  });
}

export async function revokeTrustConsent(tgUserId: number, profileId: string): Promise<boolean> {
  const s = sql();
  await ensureTrustSchema();
  return await s.begin(async (tx) => {
    const [current] = await tx<
      { status: TrustStatus; state: TrustState | null; role: TrustRole | null }[]
    >`
      SELECT pt.status, pt.state, pt.subject_role AS role FROM profile_representatives pr
      JOIN profile_trust pt ON pt.profile_id = pr.profile_id
      WHERE pr.profile_id = ${profileId} AND pr.tg_user_id = ${tgUserId}
        AND pr.status IN ('pending', 'active') LIMIT 1`;
    // A revoked representative can no longer reset the profile's verification.
    if (!current) return false;
    await tx`UPDATE profile_representatives SET status = 'revoked', revoked_at = now(), consent_withdrawn_at = now(), updated_at = now()
      WHERE profile_id = ${profileId} AND tg_user_id = ${tgUserId}`;
    await tx`UPDATE profile_trust SET status = 'reverification', state = 'pending_review', state_updated_at = now(), reviewed_at = NULL, valid_until = NULL, updated_at = now()
      WHERE profile_id = ${profileId}`;
    await tx`
      INSERT INTO trust_audit (profile_id, actor_tg_id, action, from_status, to_status, from_state, to_state, decision_code)
      VALUES (${profileId}, ${tgUserId}, 'revoke_consent', ${current.status}, 'reverification',
        ${stateFromStored(current.status, current.role, current.state)}, 'pending_review', 'consent_withdrawn')`;
    return true;
  });
}

export type AdminRelationshipResult =
  { ok: true } | { ok: false; reason: "not_found" | "evidence_missing" };

/** consent_scope of a representation the house itself holds for its own profile. */
const HOUSE_SCOPE = "house_representation";

/**
 * A manager confirms or revokes the profile relationship directly, without a
 * claim from the profile's side. A pending or admin-revoked claim is
 * activated as is; with no claim (or one the claimant withdrew) the house
 * itself becomes the representing agency. Same evidence rule as a reviewed
 * claim: age and publication consent must be current.
 */
export async function adminSetRelationship(
  adminTgUserId: number,
  profileId: string,
  on: boolean,
  /** The relationship the manager chose; without it the existing claim's role is kept. */
  requestedRole?: TrustRole,
): Promise<AdminRelationshipResult> {
  const s = sql();
  await ensureTrustSchema();
  await ensureComplianceSchema();
  return await s.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${profileId}, 17))`;
    const [profile] = await tx<
      {
        id: string;
        status: TrustStatus | null;
        state: TrustState | null;
        role: TrustRole | null;
        rep_tg_id: string | null;
        rep_role: TrustRole | null;
        rep_scope: string | null;
        consent_withdrawn_at: Date | null;
        age_checked_at: Date | null;
        age_expires_at: Date | null;
        age_revoked_at: Date | null;
        consent_at: Date | null;
        consent_expires_at: Date | null;
        consent_revoked_at: Date | null;
      }[]
    >`
      SELECT p.id, pt.status, pt.state, pt.subject_role AS role,
        pr.tg_user_id AS rep_tg_id, pr.role AS rep_role, pr.consent_scope AS rep_scope,
        pr.consent_withdrawn_at,
        c.age_checked_at, c.age_expires_at, c.age_revoked_at,
        c.consent_at, c.consent_expires_at, c.consent_revoked_at
      FROM profiles p
        LEFT JOIN profile_trust pt ON pt.profile_id = p.id
        LEFT JOIN profile_representatives pr ON pr.profile_id = p.id
        LEFT JOIN profile_compliance c ON c.profile_id = p.id
      WHERE p.id = ${profileId} LIMIT 1`;
    if (!profile) return { ok: false as const, reason: "not_found" as const };
    const fromStatus = profile.status ?? "unverified";
    const fromState = stateFromStored(fromStatus, profile.role, profile.state);

    if (!on) {
      if (profile.rep_scope === HOUSE_SCOPE) {
        await tx`DELETE FROM profile_representatives WHERE profile_id = ${profileId}`;
      } else {
        await tx`UPDATE profile_representatives SET status = 'revoked', revoked_at = now(),
          updated_at = now() WHERE profile_id = ${profileId}`;
      }
      await tx`UPDATE profile_trust SET status = 'unverified', state = NULL, state_updated_at = now(),
        reviewed_by_tg_id = ${adminTgUserId}, reviewed_at = NULL, valid_until = NULL,
        updated_at = now() WHERE profile_id = ${profileId}`;
      await tx`
        INSERT INTO trust_audit (profile_id, actor_tg_id, action, from_status, to_status, role, decision_code, from_state, to_state)
        VALUES (${profileId}, ${adminTgUserId}, 'review', ${fromStatus}, 'unverified', ${profile.role}, 'manual_review', ${fromState}, NULL)`;
      return { ok: true as const };
    }

    const now = Date.now();
    const fresh = (value: Date | null) => !!value && new Date(value).getTime() > now;
    const ageConfirmed =
      !!profile.age_checked_at && !profile.age_revoked_at && fresh(profile.age_expires_at);
    const consentConfirmed =
      !!profile.consent_at && !profile.consent_revoked_at && fresh(profile.consent_expires_at);
    if (!ageConfirmed || !consentConfirmed)
      return { ok: false as const, reason: "evidence_missing" as const };

    const keepClaim = profile.rep_tg_id !== null && !profile.consent_withdrawn_at;
    const role: TrustRole = requestedRole ?? (keepClaim ? (profile.rep_role ?? "owner") : "agency");
    if (keepClaim) {
      await tx`UPDATE profile_representatives SET role = ${role}, status = 'active', revoked_at = NULL,
        consent_expires_at = GREATEST(COALESCE(consent_expires_at, now()), now() + interval '180 days'),
        updated_at = now() WHERE profile_id = ${profileId}`;
    } else {
      await tx`
        INSERT INTO profile_representatives
          (profile_id, tg_user_id, role, status, consent_at, consent_scope, consent_version,
           consent_expires_at, consent_withdrawn_at, requested_at, revoked_at, updated_at)
        VALUES (${profileId}, ${adminTgUserId}, ${role}, 'active', now(), ${HOUSE_SCOPE},
          'trust-v1', now() + interval '180 days', NULL, now(), NULL, now())
        ON CONFLICT (profile_id) DO UPDATE SET tg_user_id = EXCLUDED.tg_user_id, role = EXCLUDED.role,
          status = 'active', consent_at = now(), consent_scope = EXCLUDED.consent_scope,
          consent_version = 'trust-v1', consent_expires_at = EXCLUDED.consent_expires_at,
          consent_withdrawn_at = NULL, requested_at = now(), revoked_at = NULL, updated_at = now()`;
    }
    const targetState = stateForReview(role, "verified");
    await tx`
      INSERT INTO profile_trust (profile_id, status, state, subject_role, reviewed_by_tg_id, reviewed_at, valid_until, state_updated_at, updated_at)
      VALUES (${profileId}, 'verified', ${targetState}, ${role}, ${adminTgUserId}, now(), now() + interval '180 days', now(), now())
      ON CONFLICT (profile_id) DO UPDATE SET status = 'verified', state = EXCLUDED.state,
        subject_role = EXCLUDED.subject_role, reviewed_by_tg_id = EXCLUDED.reviewed_by_tg_id,
        reviewed_at = now(), valid_until = EXCLUDED.valid_until, state_updated_at = now(), updated_at = now()`;
    await tx`
      INSERT INTO trust_audit (profile_id, actor_tg_id, action, from_status, to_status, role, decision_code, from_state, to_state)
      VALUES (${profileId}, ${adminTgUserId}, 'review', ${fromStatus}, 'verified', ${role}, 'manual_review', ${fromState}, ${targetState})`;
    return { ok: true as const };
  });
}

/** The relationship currently on record, for the manager's role picker. */
export async function adminRelationshipRole(profileId: string): Promise<TrustRole | null> {
  if (!dbAvailable()) return null;
  await ensureTrustSchema();
  const [row] = await sql()<{ role: TrustRole | null }[]>`
    SELECT COALESCE(pt.subject_role, pr.role) AS role
    FROM profiles p
      LEFT JOIN profile_trust pt ON pt.profile_id = p.id
      LEFT JOIN profile_representatives pr ON pr.profile_id = p.id
    WHERE p.id = ${profileId} LIMIT 1`;
  return row?.role ?? null;
}

export type TrustReportResult =
  | { ok: true; reportId: string }
  | { ok: false; reason: "unavailable" | "not_found" | "rate_limited" | "duplicate" };

/** Reports retain only a reason code; free-form accusations and documents are not accepted. */
export async function reportTrust(
  reporterTgUserId: number,
  profileId: string,
  reason: TrustReportReason,
): Promise<TrustReportResult> {
  if (!dbAvailable()) return { ok: false, reason: "unavailable" };
  if (!(await getProfileById(profileId))) return { ok: false, reason: "not_found" };
  const s = sql();
  await ensureTrustSchema();
  const [duplicate] = await s<{ id: string }[]>`
    SELECT id FROM trust_reports WHERE profile_id = ${profileId} AND reporter_tg_id = ${reporterTgUserId}
      AND reason = ${reason} AND status = 'open' AND expires_at > now() LIMIT 1`;
  if (duplicate) return { ok: false, reason: "duplicate" };
  const [recent] = await s<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM trust_reports WHERE reporter_tg_id = ${reporterTgUserId}
      AND created_at > now() - interval '1 day'`;
  if ((recent?.n ?? 0) >= 10) return { ok: false, reason: "rate_limited" };
  return await s.begin(async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO trust_reports (profile_id, reporter_tg_id, reason) VALUES (${profileId}, ${reporterTgUserId}, ${reason}) RETURNING id`;
    const [trust] = await tx<
      { status: TrustStatus; state: TrustState | null; role: TrustRole | null }[]
    >`
      SELECT status, state, subject_role AS role FROM profile_trust WHERE profile_id = ${profileId}`;
    const state = stateFromStored(
      trust?.status ?? "unverified",
      trust?.role ?? null,
      trust?.state ?? null,
    );
    await tx`
      INSERT INTO trust_audit (profile_id, actor_tg_id, action, from_status, to_status, role, decision_code, from_state, to_state, correlation_id)
      VALUES (${profileId}, ${reporterTgUserId}, 'report', ${trust?.status ?? "unverified"}, ${trust?.status ?? "unverified"},
        ${trust?.role}, 'report_action', ${state}, ${state}, ${row.id})`;
    return { ok: true as const, reportId: row.id };
  });
}

const TRUST_REASON_FOR_REPORT: Partial<Record<ReportReason, TrustReportReason>> = {
  consent: "no_consent",
  photos: "impersonation",
  minor: "safety_concern",
};

/**
 * A bot complaint about a profile that carries (or awaits) a reviewed
 * relationship also challenges that relationship, so it is copied to the
 * trust queue. The listing itself is still moderated from the original report
 * ("Размещ."); the copy only lets an admin suspend or block the trust signal.
 * Profiles without a live trust record stay with listing moderation alone.
 */
export async function mirrorReportToTrust(
  reporterTgUserId: number,
  profileId: string,
  reason: ReportReason,
): Promise<boolean> {
  const trustReason = TRUST_REASON_FOR_REPORT[reason];
  if (!trustReason || !dbAvailable()) return false;
  await ensureTrustSchema();
  const [live] = await sql()<{ n: number }[]>`
    SELECT 1 AS n FROM profile_trust WHERE profile_id = ${profileId}
      AND status IN ('pending','verified','reverification') LIMIT 1`;
  if (!live) return false;
  return (await reportTrust(reporterTgUserId, profileId, trustReason)).ok;
}

export async function listTrustReports(): Promise<TrustReport[]> {
  const s = sql();
  await ensureTrustSchema();
  return await s<TrustReport[]>`
    SELECT tr.id, tr.profile_id AS "profileId", p.name AS "profileName", tr.reason, tr.status,
      tr.created_at AS "createdAt", tr.expires_at AS "expiresAt"
    FROM trust_reports tr JOIN profiles p ON p.id = tr.profile_id
    WHERE tr.status = 'open' AND tr.expires_at > now() ORDER BY tr.created_at ASC LIMIT 100`;
}

export type TrustModeration = "dismiss" | "suspend" | "block";

export async function resolveTrustReport(
  adminTgUserId: number,
  reportId: string,
  moderation: TrustModeration,
  decisionCode: TrustDecisionCode,
): Promise<TrustReviewResult> {
  const s = sql();
  await ensureTrustSchema();
  return await s.begin(async (tx) => {
    const [report] = await tx<
      {
        profile_id: string;
        status: TrustReportStatus;
        trust_status: TrustStatus | null;
        state: TrustState | null;
        role: TrustRole | null;
      }[]
    >`
      SELECT tr.profile_id, tr.status, pt.status AS trust_status, pt.state, pt.subject_role AS role
      FROM trust_reports tr LEFT JOIN profile_trust pt ON pt.profile_id = tr.profile_id
      WHERE tr.id = ${reportId} FOR UPDATE OF tr`;
    if (!report || report.status !== "open")
      return { ok: false as const, reason: "not_pending" as const };
    if (moderation === "dismiss") {
      await tx`UPDATE trust_reports SET status = 'dismissed', resolved_at = now(), resolved_by_tg_id = ${adminTgUserId} WHERE id = ${reportId}`;
      await tx`
        INSERT INTO trust_audit (profile_id, actor_tg_id, action, from_status, to_status, role, decision_code, from_state, to_state, correlation_id)
        VALUES (${report.profile_id}, ${adminTgUserId}, 'moderate', ${report.trust_status ?? "unverified"}, ${report.trust_status ?? "unverified"},
          ${report.role}, ${decisionCode}, ${stateFromStored(report.trust_status ?? "unverified", report.role, report.state)},
          ${stateFromStored(report.trust_status ?? "unverified", report.role, report.state)}, ${reportId})`;
      return { ok: true as const, status: report.trust_status ?? "unverified" };
    }
    const fromState = stateFromStored(
      report.trust_status ?? "unverified",
      report.role,
      report.state,
    );
    const targetState: TrustState = moderation === "suspend" ? "suspended" : "blocked";
    if (!canTransitionTrustState(fromState, targetState))
      return { ok: false as const, reason: "not_pending" as const };
    const targetStatus: TrustStatus = moderation === "suspend" ? "reverification" : "rejected";
    await tx`
      INSERT INTO profile_trust (profile_id, status, state, subject_role, state_updated_at)
      VALUES (${report.profile_id}, ${targetStatus}, ${targetState}, ${report.role}, now())
      ON CONFLICT (profile_id) DO UPDATE SET status = EXCLUDED.status, state = EXCLUDED.state,
        state_updated_at = now(), updated_at = now()`;
    await tx`UPDATE profile_representatives SET status = 'revoked', revoked_at = now(), consent_withdrawn_at = now(), updated_at = now()
      WHERE profile_id = ${report.profile_id}`;
    await tx`UPDATE trust_reports SET status = 'actioned', resolved_at = now(), resolved_by_tg_id = ${adminTgUserId} WHERE id = ${reportId}`;
    await tx`
      INSERT INTO trust_audit (profile_id, actor_tg_id, action, from_status, to_status, role, decision_code, from_state, to_state, correlation_id)
      VALUES (${report.profile_id}, ${adminTgUserId}, 'moderate', ${report.trust_status ?? "unverified"}, ${targetStatus},
        ${report.role}, ${decisionCode}, ${fromState}, ${targetState}, ${reportId})`;
    return { ok: true as const, status: targetStatus };
  });
}

export async function purgeExpiredTrustReports(): Promise<number> {
  if (!dbAvailable()) return 0;
  const s = sql();
  await ensureTrustSchema();
  const rows = await s`DELETE FROM trust_reports WHERE expires_at <= now() RETURNING id`;
  return rows.length;
}
