import crypto from "node:crypto";
import { dbAvailable, ensureSchema, sql } from "./db";
import { isOwnerId, setStaffIds } from "./telegram-auth";

// Managers. An owner (ADMIN_IDS) invites a manager with a one-time link
// t.me/<bot>?start=staff_<token>; whoever opens it within a day becomes a
// manager: they get new requests, the admin menu and the client base, but not
// settings, prices, refunds, deletions, exports or backups (owner only).
//
// The ids are cached in memory (setStaffIds) so every synchronous permission
// check (isAdmin, adminIds) sees managers without a database round trip.

export type StaffMember = {
  tg_user_id: number;
  name: string;
  added_by: number | null;
  created_at: string;
};

const INVITE_TTL_HOURS = 24;
export const STAFF_RE = /^staff_([A-Za-z0-9_-]{16,40})$/;

let _ready: Promise<void> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

function ensureStaff(): Promise<void> {
  if (!_ready) {
    _ready = (async () => {
      await ensureSchema();
      const s = sql();
      await s`
        CREATE TABLE IF NOT EXISTS staff (
          tg_user_id BIGINT PRIMARY KEY,
          name TEXT NOT NULL DEFAULT '',
          added_by BIGINT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS staff_invites (
          token TEXT PRIMARY KEY,
          created_by BIGINT NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          used_by BIGINT,
          used_at TIMESTAMPTZ
        )
      `;
    })().catch((e) => {
      _ready = null;
      throw e;
    });
  }
  return _ready;
}

/** Reload the managers into the in-memory cache. */
export async function refreshStaff(): Promise<number[]> {
  if (!dbAvailable()) return [];
  await ensureStaff();
  const rows = await sql()<{ tg_user_id: string }[]>`SELECT tg_user_id FROM staff`;
  const ids = rows.map((r) => Number(r.tg_user_id));
  setStaffIds(ids);
  return ids;
}

/** Load managers now and keep them fresh (another instance may change them). */
export function startStaffSync(): void {
  if (timer || !dbAvailable()) return;
  void refreshStaff().catch((e) => console.error("[staff] load failed:", e));
  timer = setInterval(() => {
    void refreshStaff().catch((e) => console.error("[staff] refresh failed:", e));
  }, 60_000);
  timer.unref?.();
}

export async function listStaff(): Promise<StaffMember[]> {
  await ensureStaff();
  const rows = await sql()<StaffMember[]>`SELECT * FROM staff ORDER BY created_at`;
  return rows.map((r) => ({
    ...r,
    tg_user_id: Number(r.tg_user_id),
    added_by: r.added_by === null ? null : Number(r.added_by),
  }));
}

/** A one-time invitation token, valid for a day. Only owners may create one. */
export async function createInvite(ownerId: number): Promise<string> {
  if (!isOwnerId(ownerId)) throw new Error("FORBIDDEN");
  await ensureStaff();
  const token = crypto.randomBytes(18).toString("base64url");
  await sql()`
    INSERT INTO staff_invites (token, created_by, expires_at)
    VALUES (${token}, ${ownerId}, now() + ${INVITE_TTL_HOURS}::int * interval '1 hour')`;
  return token;
}

export type InviteOutcome =
  { ok: true; invitedBy: number } | { ok: false; reason: "invalid" | "owner" | "already" };

/** Someone opened an invitation link: make them a manager (once per link). */
export async function acceptInvite(
  token: string,
  user: { id: number; name: string },
): Promise<InviteOutcome> {
  await ensureStaff();
  if (isOwnerId(user.id)) return { ok: false, reason: "owner" };
  const s = sql();
  const [inv] = await s<{ created_by: string }[]>`
    UPDATE staff_invites SET used_by = ${user.id}, used_at = now()
    WHERE token = ${token} AND used_by IS NULL AND expires_at > now()
    RETURNING created_by`;
  if (!inv) {
    const [mine] = await s`SELECT 1 FROM staff WHERE tg_user_id = ${user.id}`;
    return { ok: false, reason: mine ? "already" : "invalid" };
  }
  const invitedBy = Number(inv.created_by);
  await s`
    INSERT INTO staff (tg_user_id, name, added_by)
    VALUES (${user.id}, ${user.name.slice(0, 120)}, ${invitedBy})
    ON CONFLICT (tg_user_id) DO UPDATE SET name = EXCLUDED.name`;
  await refreshStaff();
  return { ok: true, invitedBy };
}

export async function removeStaff(tgUserId: number): Promise<boolean> {
  await ensureStaff();
  const rows = await sql()`DELETE FROM staff WHERE tg_user_id = ${tgUserId} RETURNING tg_user_id`;
  await refreshStaff();
  return rows.length > 0;
}

export const staffInviteLink = (bot: string, token: string) =>
  `https://t.me/${bot}?start=staff_${token}`;
