import crypto from "node:crypto";
import { dbAvailable, ensureSchema, sql } from "./db";
import { ensureModelChatSchema, clientAlias } from "./model-chat";
import { ensureTrustSchema } from "./trust";
import { deletePhotoFile, savePhotoDetailed, type PhotoRejectReason } from "./uploads";
import { ensureCalendarSchema } from "./calendar";
import { inHorizon, todayKey } from "@/lib/calendar";

// The model's cabinet: the person behind a profile — the model's own Telegram
// account linked for chats, or a representative the managers verified — sees
// how the profile does, marks busy days, sends new photos for moderation and
// manages who may write to her. Nothing here publishes anything by itself:
// new photos wait for a manager.

export type StudioProfile = {
  id: string;
  name: string;
  city: string;
  status: string;
  /** How this person is linked to the profile. */
  link: "chat" | "owner" | "agency" | "manager";
};

/** Profiles this Telegram user may manage. */
export async function managedProfiles(userId: number): Promise<StudioProfile[]> {
  if (!dbAvailable()) return [];
  await ensureModelChatSchema();
  await ensureTrustSchema();
  const rows = await sql()<
    { id: string; name: string; city_slug: string; status: string; link: string }[]
  >`
    SELECT p.id, p.name, p.city_slug, p.status,
      COALESCE(r.role, 'chat') AS link
    FROM profiles p
    LEFT JOIN profile_representatives r
      ON r.profile_id = p.id AND r.tg_user_id = ${userId} AND r.status = 'active'
    WHERE p.chat_tg_id = ${userId} OR r.profile_id IS NOT NULL
    ORDER BY p.name`;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city_slug,
    status: r.status,
    link: (["owner", "agency", "manager"].includes(r.link) ? r.link : "chat") as StudioProfile["link"],
  }));
}

export async function canManageProfile(userId: number, profileId: string): Promise<boolean> {
  return (await managedProfiles(userId)).some((p) => p.id === profileId);
}

export type StudioAvailabilityInput = {
  busy: string[];
  free: string[];
};

export type StudioAvailability = StudioAvailabilityInput & {
  ok: true;
  profileId: string;
  replayed: boolean;
};

/**
 * Availability mutations are deliberately normalised before they reach SQL.
 * A day sent in both lists is free, matching the historical setBusyDays
 * behaviour. Out-of-horizon days are ignored rather than stored as stale data.
 */
export function normalizeStudioAvailability(
  profileId: string,
  input: StudioAvailabilityInput,
  today = todayKey(),
): Omit<StudioAvailability, "ok" | "replayed"> {
  const free = [...new Set(input.free)].filter((day) => inHorizon(day, today));
  const freeSet = new Set(free);
  const busy = [...new Set(input.busy)].filter(
    (day) => inHorizon(day, today) && !freeSet.has(day),
  );
  return { profileId, busy, free };
}

/** A stable fallback makes retries idempotent for older callers too. */
export function studioAvailabilityKey(
  profileId: string,
  input: StudioAvailabilityInput,
): string {
  const canonical = JSON.stringify({
    profileId,
    busy: [...new Set(input.busy)].sort(),
    free: [...new Set(input.free)].sort(),
  });
  return `legacy:${crypto.createHash("sha256").update(canonical).digest("hex")}`;
}

const IDEMPOTENCY_KEY_MAX = 128;
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;

function availabilityPayloadMatches(
  row: { profile_id: string; busy_days: string[]; free_days: string[] },
  expected: Omit<StudioAvailability, "ok" | "replayed">,
): boolean {
  return (
    row.profile_id === expected.profileId &&
    JSON.stringify(row.busy_days) === JSON.stringify(expected.busy) &&
    JSON.stringify(row.free_days) === JSON.stringify(expected.free)
  );
}

/**
 * Atomically update availability after rechecking the manager/model link.
 * The idempotency record and calendar writes share one transaction, so a
 * retry cannot observe a recorded mutation whose calendar write rolled back.
 */
export async function updateStudioAvailability(
  userId: number,
  profileId: string,
  input: StudioAvailabilityInput,
  idempotencyKey: string,
): Promise<StudioAvailability> {
  if (!dbAvailable()) throw new Error("DATABASE_UNAVAILABLE");
  if (!IDEMPOTENCY_KEY_RE.test(idempotencyKey) || idempotencyKey.length > IDEMPOTENCY_KEY_MAX) {
    throw new Error("INVALID_IDEMPOTENCY_KEY");
  }
  if (!(await canManageProfile(userId, profileId))) throw new Error("FORBIDDEN");

  const normalized = normalizeStudioAvailability(profileId, input);
  await ensureStudioSchema();
  await ensureCalendarSchema();
  const s = sql();

  return s.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`${userId}:${idempotencyKey}`}, 0))`;
    const [previous] = await tx<
      { profile_id: string; busy_days: string[]; free_days: string[] }[]
    >`
      SELECT profile_id, busy_days, free_days
      FROM studio_availability_mutations
      WHERE user_id = ${userId} AND idempotency_key = ${idempotencyKey}
      FOR UPDATE`;
    if (previous) {
      if (!availabilityPayloadMatches(previous, normalized)) throw new Error("IDEMPOTENCY_CONFLICT");
      return { ok: true as const, ...normalized, replayed: true };
    }

    const [managed] = await tx<{ id: string }[]>`
      SELECT p.id
      FROM profiles p
      LEFT JOIN profile_representatives r
        ON r.profile_id = p.id AND r.tg_user_id = ${userId} AND r.status = 'active'
      WHERE p.id = ${profileId}
        AND (p.chat_tg_id = ${userId} OR r.profile_id IS NOT NULL)
      LIMIT 1`;
    if (!managed) throw new Error("FORBIDDEN");

    if (normalized.busy.length) {
      await tx`
        INSERT INTO profile_busy_days (profile_id, day)
        SELECT ${profileId}::uuid, d::date
        FROM unnest(${normalized.busy}::text[]) AS d
        ON CONFLICT DO NOTHING`;
    }
    if (normalized.free.length) {
      await tx`
        DELETE FROM profile_busy_days
        WHERE profile_id = ${profileId}::uuid AND day = ANY(${normalized.free}::date[])`;
    }
    await tx`
      INSERT INTO studio_availability_mutations
        (user_id, profile_id, idempotency_key, busy_days, free_days)
      VALUES
        (${userId}, ${profileId}::uuid, ${idempotencyKey},
         ${normalized.busy}::text[], ${normalized.free}::text[])`;
    return { ok: true as const, ...normalized, replayed: false };
  });
}

// ---------- statistics ----------

export type StudioStats = {
  views7: number;
  views30: number;
  /** Distinct anonymous visits that opened the profile, last 30 days. */
  visitors30: number;
  favorites30: number;
  requests30: number;
  chats30: number;
  /** Profile views per day, oldest first, last 14 days (Moscow days). */
  daily: { day: string; views: number }[];
};

export async function studioStats(profileId: string): Promise<StudioStats> {
  const empty: StudioStats = {
    views7: 0,
    views30: 0,
    visitors30: 0,
    favorites30: 0,
    requests30: 0,
    chats30: 0,
    daily: [],
  };
  if (!dbAvailable()) return empty;
  const { ensureAnalyticsSchema } = await import("./analytics");
  await ensureAnalyticsSchema();
  await ensureModelChatSchema();
  const s = sql();
  const [e] = await s<
    { views7: number; views30: number; visitors30: number; favorites30: number }[]
  >`
    SELECT
      COUNT(*) FILTER (WHERE kind = 'profile_view' AND created_at > now() - interval '7 days')::int AS views7,
      COUNT(*) FILTER (WHERE kind = 'profile_view')::int AS views30,
      COUNT(DISTINCT visit) FILTER (WHERE kind = 'profile_view')::int AS visitors30,
      COUNT(*) FILTER (WHERE kind = 'favorite')::int AS favorites30
    FROM events
    WHERE profile_id = ${profileId} AND created_at > now() - interval '30 days'`;
  const [l] = await s<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM leads
    WHERE profile_id = ${profileId} AND created_at > now() - interval '30 days'`;
  const [c] = await s<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM model_chats
    WHERE profile_id = ${profileId} AND created_at > now() - interval '30 days'`;
  const daily = await s<{ day: string; views: number }[]>`
    SELECT to_char(d, 'YYYY-MM-DD') AS day,
      (SELECT COUNT(*)::int FROM events
        WHERE profile_id = ${profileId} AND kind = 'profile_view'
          AND (created_at AT TIME ZONE 'Europe/Moscow')::date = d::date) AS views
    FROM generate_series(
      (now() AT TIME ZONE 'Europe/Moscow')::date - 13,
      (now() AT TIME ZONE 'Europe/Moscow')::date,
      interval '1 day') AS d
    ORDER BY d`;
  return {
    views7: e?.views7 ?? 0,
    views30: e?.views30 ?? 0,
    visitors30: e?.visitors30 ?? 0,
    favorites30: e?.favorites30 ?? 0,
    requests30: l?.n ?? 0,
    chats30: c?.n ?? 0,
    daily,
  };
}

// ---------- conversations ----------

export type StudioChat = {
  id: string;
  alias: string;
  status: string;
  lastAt: string;
  verifiedGuest: boolean;
};

/** The profile's conversations, newest first, with the guests' "verified" mark. */
export async function studioChats(profileId: string, limit = 30): Promise<StudioChat[]> {
  if (!dbAvailable()) return [];
  await ensureModelChatSchema();
  const rows = await sql()<{ id: string; client_tg_id: string; status: string; last_at: Date }[]>`
    SELECT id, client_tg_id, status, last_at FROM model_chats
    WHERE profile_id = ${profileId} ORDER BY last_at DESC LIMIT ${limit}`;
  const verified = await verifiedGuests(rows.map((r) => Number(r.client_tg_id)));
  return rows.map((r) => ({
    id: r.id,
    alias: clientAlias(r.id),
    status: r.status,
    lastAt: new Date(r.last_at).toISOString(),
    verifiedGuest: verified.has(Number(r.client_tg_id)),
  }));
}

/**
 * "Verified guest": someone the agency already knows — paid for access, had a
 * transfer confirmed by a manager, or had a request completed. Shown to models
 * so they know who they're talking to; the guest's identity is never shown.
 */
export async function verifiedGuests(ids: number[]): Promise<Set<number>> {
  const out = new Set<number>();
  const uniq = [...new Set(ids.filter((n) => Number.isSafeInteger(n) && n > 0))];
  if (!uniq.length || !dbAvailable()) return out;
  const s = sql();
  const tables = await s<{ t: string | null }[]>`
    SELECT to_regclass('club_payments')::text AS t
    UNION ALL SELECT to_regclass('club_manual_orders')::text`;
  const has = (name: string) => tables.some((r) => r.t === name);
  const add = (rows: { id: string }[]) => rows.forEach((r) => out.add(Number(r.id)));
  if (has("club_payments")) {
    add(await s<{ id: string }[]>`
      SELECT DISTINCT tg_user_id::text AS id FROM club_payments
      WHERE status = 'paid' AND tg_user_id IN ${s(uniq)}`);
  }
  if (has("club_manual_orders")) {
    add(await s<{ id: string }[]>`
      SELECT DISTINCT tg_user_id::text AS id FROM club_manual_orders
      WHERE status = 'paid' AND tg_user_id IN ${s(uniq)}`);
  }
  add(await s<{ id: string }[]>`
    SELECT DISTINCT tg_user_id::text AS id FROM leads
    WHERE status = 'closed' AND COALESCE(outcome, 'done') = 'done' AND tg_user_id IN ${s(uniq)}`);
  return out;
}

// ---------- photos sent for moderation ----------

export type PhotoSubmission = {
  id: string;
  profileId: string;
  profileName: string;
  fileName: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  /** Who sent it (told about the decision). */
  tgUserId: number;
};

/** A model may have this many photos waiting at once. */
export const MAX_PENDING_PHOTOS = 10;

let _schema: Promise<void> | null = null;

export function ensureStudioSchema(): Promise<void> {
  if (!_schema) {
    const s = sql();
    _schema = (async () => {
      await ensureSchema();
      await s`
        CREATE TABLE IF NOT EXISTS photo_submissions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          tg_user_id BIGINT NOT NULL,
          file_name TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          reviewed_by TEXT,
          reviewed_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_photo_submissions_status ON photo_submissions(status, created_at)`;
      await s`
        CREATE TABLE IF NOT EXISTS studio_availability_mutations (
          user_id BIGINT NOT NULL,
          profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          idempotency_key TEXT NOT NULL,
          busy_days TEXT[] NOT NULL DEFAULT '{}',
          free_days TEXT[] NOT NULL DEFAULT '{}',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (user_id, idempotency_key)
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_studio_availability_mutations_profile ON studio_availability_mutations(profile_id, created_at)`;
    })().catch((e) => {
      _schema = null;
      throw e;
    });
  }
  return _schema;
}

type SubmissionRow = {
  id: string;
  profile_id: string;
  name: string;
  file_name: string;
  status: PhotoSubmission["status"];
  created_at: Date;
  tg_user_id: string;
};

const mapSubmission = (r: SubmissionRow): PhotoSubmission => ({
  id: r.id,
  profileId: r.profile_id,
  profileName: r.name,
  fileName: r.file_name,
  status: r.status,
  createdAt: new Date(r.created_at).toISOString(),
  tgUserId: Number(r.tg_user_id),
});

export type SubmitPhotoResult =
  | { ok: true; submission: PhotoSubmission }
  | { ok: false; reason: PhotoRejectReason | "too_many" };

export async function submitPhoto(
  userId: number,
  profileId: string,
  buffer: Buffer,
): Promise<SubmitPhotoResult> {
  await ensureStudioSchema();
  const [{ n }] = await sql()<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM photo_submissions
    WHERE profile_id = ${profileId} AND status = 'pending'`;
  if (n >= MAX_PENDING_PHOTOS) return { ok: false, reason: "too_many" };
  const saved = await savePhotoDetailed(buffer);
  if (!saved.ok) return saved;
  const [row] = await sql()<SubmissionRow[]>`
    WITH ins AS (
      INSERT INTO photo_submissions ${sql()({
        profile_id: profileId,
        tg_user_id: userId,
        file_name: saved.name,
      })}
      RETURNING *
    )
    SELECT ins.*, p.name FROM ins JOIN profiles p ON p.id = ins.profile_id`;
  return { ok: true, submission: mapSubmission(row) };
}

export async function photoSubmissions(
  filter: { profileId?: string; status?: PhotoSubmission["status"] } = {},
  limit = 50,
): Promise<PhotoSubmission[]> {
  if (!dbAvailable()) return [];
  await ensureStudioSchema();
  const s = sql();
  const rows = await s<SubmissionRow[]>`
    SELECT ps.*, p.name FROM photo_submissions ps JOIN profiles p ON p.id = ps.profile_id
    WHERE (${filter.profileId ?? null}::uuid IS NULL OR ps.profile_id = ${filter.profileId ?? null}::uuid)
      AND (${filter.status ?? null}::text IS NULL OR ps.status = ${filter.status ?? null}::text)
    ORDER BY ps.created_at DESC LIMIT ${limit}`;
  return rows.map(mapSubmission);
}

/**
 * A manager's decision. Approved: the photo joins the end of the gallery. The
 * manager has just looked at it, so it doesn't send a verified profile back
 * to re-verification the way an unreviewed edit does.
 */
export async function reviewPhotoSubmission(
  id: string,
  approve: boolean,
  by: string,
): Promise<PhotoSubmission | null> {
  await ensureStudioSchema();
  await ensureTrustSchema();
  const row = await sql().begin(async (tx) => {
    const [sub] = await tx<SubmissionRow[]>`
      UPDATE photo_submissions ps
      SET status = ${approve ? "approved" : "rejected"}, reviewed_by = ${by}, reviewed_at = now()
      FROM profiles p
      WHERE ps.id = ${id} AND ps.status = 'pending' AND p.id = ps.profile_id
      RETURNING ps.*, p.name`;
    if (!sub || !approve) return sub ?? null;
    await tx`SELECT set_config('trust.skip_reverify', 'on', true)`;
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${sub.profile_id}, 0))`;
    await tx`
      INSERT INTO photos (profile_id, file_name, sort_order)
      SELECT ${sub.profile_id}::uuid, ${sub.file_name},
        COALESCE(MAX(sort_order) + 1, 0) FROM photos WHERE profile_id = ${sub.profile_id}`;
    return sub;
  });
  if (row && !approve) await deletePhotoFile(row.file_name).catch(() => {});
  return row ? mapSubmission(row) : null;
}
