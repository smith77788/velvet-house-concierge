import crypto from "node:crypto";
import { dbAvailable, ensureSchema, sql } from "./db";

// Video verification: the model (or the profile's representative) records a
// short video or a round video note showing the code of the day; a manager
// compares it with the photos and approves. The profile then shows "verified
// by video N days ago" — the date matters as much as the badge, so it fades
// once the check grows old.

/** How long the code of a started check stays valid. */
export const VIDEO_CODE_MINUTES = 30;
/** A check older than this no longer counts as recent on the profile. */
export const VIDEO_FRESH_DAYS = 30;

export type VideoCheckStatus = "awaiting" | "pending" | "approved" | "rejected";

export type VideoCheck = {
  id: string;
  profileId: string;
  profileName: string;
  tgUserId: number;
  code: string;
  status: VideoCheckStatus;
  fileId: string | null;
  kind: "video" | "video_note" | null;
  createdAt: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
};

let _schema: Promise<void> | null = null;

export function ensureVideoCheckSchema(): Promise<void> {
  if (!_schema) {
    const s = sql();
    _schema = (async () => {
      await ensureSchema();
      await s`
        CREATE TABLE IF NOT EXISTS profile_video_checks (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          tg_user_id BIGINT NOT NULL,
          code TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'awaiting',
          file_id TEXT,
          kind TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          submitted_at TIMESTAMPTZ,
          reviewed_at TIMESTAMPTZ,
          reviewed_by TEXT
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_video_checks_profile ON profile_video_checks(profile_id, status, reviewed_at DESC)`;
      await s`CREATE INDEX IF NOT EXISTS idx_video_checks_user ON profile_video_checks(tg_user_id, created_at DESC)`;
    })().catch((e) => {
      _schema = null;
      throw e;
    });
  }
  return _schema;
}

type Row = {
  id: string;
  profile_id: string;
  name: string;
  tg_user_id: string;
  code: string;
  status: VideoCheckStatus;
  file_id: string | null;
  kind: string | null;
  created_at: Date;
  submitted_at: Date | null;
  reviewed_at: Date | null;
  reviewed_by: string | null;
};

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

function mapRow(r: Row): VideoCheck {
  return {
    id: r.id,
    profileId: r.profile_id,
    profileName: r.name,
    tgUserId: Number(r.tg_user_id),
    code: r.code,
    status: r.status,
    fileId: r.file_id,
    kind: r.kind === "video" || r.kind === "video_note" ? r.kind : null,
    createdAt: new Date(r.created_at).toISOString(),
    submittedAt: iso(r.submitted_at),
    reviewedAt: iso(r.reviewed_at),
    reviewedBy: r.reviewed_by,
  };
}

/** A four-digit code, never starting with 0 so it reads the same aloud. */
export function newVideoCode(): string {
  return String(1000 + crypto.randomInt(9000));
}

/** Start a check: the previous unanswered one of this user is replaced. */
export async function startVideoCheck(userId: number, profileId: string): Promise<string> {
  await ensureVideoCheckSchema();
  const code = newVideoCode();
  await sql().begin(async (tx) => {
    await tx`
      DELETE FROM profile_video_checks WHERE tg_user_id = ${userId} AND status = 'awaiting'`;
    await tx`
      INSERT INTO profile_video_checks ${tx({ profile_id: profileId, tg_user_id: userId, code })}`;
  });
  return code;
}

/** The user's check still waiting for its video, if the code hasn't expired. */
export async function awaitingVideoCheck(userId: number): Promise<VideoCheck | null> {
  if (!dbAvailable()) return null;
  await ensureVideoCheckSchema();
  const [row] = await sql()<Row[]>`
    SELECT v.*, p.name FROM profile_video_checks v JOIN profiles p ON p.id = v.profile_id
    WHERE v.tg_user_id = ${userId} AND v.status = 'awaiting'
      AND v.created_at > now() - make_interval(mins => ${VIDEO_CODE_MINUTES})
    ORDER BY v.created_at DESC LIMIT 1`;
  return row ? mapRow(row) : null;
}

/** Attach the recorded video; the check then waits for a manager. */
export async function submitVideoCheck(
  id: string,
  fileId: string,
  kind: "video" | "video_note",
): Promise<VideoCheck | null> {
  await ensureVideoCheckSchema();
  const [row] = await sql()<Row[]>`
    UPDATE profile_video_checks v
    SET status = 'pending', file_id = ${fileId}, kind = ${kind}, submitted_at = now()
    FROM profiles p
    WHERE v.id = ${id} AND v.status = 'awaiting' AND p.id = v.profile_id
    RETURNING v.*, p.name`;
  return row ? mapRow(row) : null;
}

/** A manager's decision; only a pending check can be decided, once. */
export async function reviewVideoCheck(
  id: string,
  approve: boolean,
  by: string,
): Promise<VideoCheck | null> {
  await ensureVideoCheckSchema();
  const [row] = await sql()<Row[]>`
    UPDATE profile_video_checks v
    SET status = ${approve ? "approved" : "rejected"}, reviewed_at = now(), reviewed_by = ${by}
    FROM profiles p
    WHERE v.id = ${id} AND v.status = 'pending' AND p.id = v.profile_id
    RETURNING v.*, p.name`;
  return row ? mapRow(row) : null;
}

export async function getVideoCheck(id: string): Promise<VideoCheck | null> {
  await ensureVideoCheckSchema();
  const [row] = await sql()<Row[]>`
    SELECT v.*, p.name FROM profile_video_checks v JOIN profiles p ON p.id = v.profile_id
    WHERE v.id = ${id}`;
  return row ? mapRow(row) : null;
}

export async function pendingVideoChecks(limit = 50): Promise<VideoCheck[]> {
  if (!dbAvailable()) return [];
  await ensureVideoCheckSchema();
  const rows = await sql()<Row[]>`
    SELECT v.*, p.name FROM profile_video_checks v JOIN profiles p ON p.id = v.profile_id
    WHERE v.status = 'pending' ORDER BY v.submitted_at LIMIT ${limit}`;
  return rows.map(mapRow);
}

/** Date of each profile's latest approved check. */
export async function lastVideoChecks(profileIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!profileIds.length || !dbAvailable()) return out;
  await ensureVideoCheckSchema();
  const rows = await sql()<{ profile_id: string; at: Date }[]>`
    SELECT profile_id, max(reviewed_at) AS at FROM profile_video_checks
    WHERE status = 'approved' AND profile_id IN ${sql()(profileIds)}
    GROUP BY profile_id`;
  for (const r of rows) out.set(r.profile_id, new Date(r.at).toISOString());
  return out;
}

/** The latest check of a profile in any state (for the model's cabinet). */
export async function latestVideoCheck(profileId: string): Promise<VideoCheck | null> {
  if (!dbAvailable()) return null;
  await ensureVideoCheckSchema();
  const [row] = await sql()<Row[]>`
    SELECT v.*, p.name FROM profile_video_checks v JOIN profiles p ON p.id = v.profile_id
    WHERE v.profile_id = ${profileId} AND v.status <> 'awaiting'
    ORDER BY v.created_at DESC LIMIT 1`;
  return row ? mapRow(row) : null;
}

/**
 * A manager confirms presence by video directly (e.g. after a video call) or
 * withdraws the current confirmation. Confirming records an approved check
 * dated now, so it ages out after VIDEO_FRESH_DAYS like any other.
 */
export async function adminSetVideoCheck(
  profileId: string,
  on: boolean,
  adminTgUserId: number,
  by: string,
): Promise<void> {
  await ensureVideoCheckSchema();
  if (on) {
    await sql()`
      INSERT INTO profile_video_checks ${sql()({
        profile_id: profileId,
        tg_user_id: adminTgUserId,
        code: "manual",
        status: "approved",
        submitted_at: new Date(),
        reviewed_at: new Date(),
        reviewed_by: by,
      })}`;
    return;
  }
  await sql()`
    UPDATE profile_video_checks
    SET status = 'rejected', reviewed_at = now(), reviewed_by = ${by}
    WHERE profile_id = ${profileId} AND status IN ('approved', 'pending')`;
}
