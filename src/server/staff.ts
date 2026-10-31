import crypto from "node:crypto";
import { dbAvailable, ensureSchema, sql } from "./db";
import { isOwnerId, setStaffIds } from "./telegram-auth";
import { DEFAULT_STAFF_PERMS, normalizePerms, type StaffPerm } from "@/lib/staff-perms";
import { broadcast, onBroadcast } from "./cluster-ipc";

// Managers. An owner (ADMIN_IDS) adds a manager by Telegram id or invites one
// with a one-time link t.me/<bot>?start=staff_<token>; whoever opens it within
// a day becomes a manager. Each manager has the permissions the owner ticked
// (src/lib/staff-perms.ts); deletions, exports, backups and the team itself
// stay with the owner.
//
// The ids are cached in memory (setStaffIds) so every synchronous permission
// check (isAdmin, adminIds) sees managers without a database round trip.

export type StaffMember = {
  tg_user_id: number;
  name: string;
  added_by: number | null;
  created_at: string;
  perms: StaffPerm[];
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
      // NULL: a manager added before permissions existed keeps the old set.
      await s`ALTER TABLE staff ADD COLUMN IF NOT EXISTS perms TEXT[]`;
      await s`
        CREATE TABLE IF NOT EXISTS staff_invites (
          token TEXT PRIMARY KEY,
          created_by BIGINT NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          used_by BIGINT,
          used_at TIMESTAMPTZ
        )
      `;
      await s`ALTER TABLE staff_invites ADD COLUMN IF NOT EXISTS perms TEXT[]`;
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
  const rows = await sql()<{ tg_user_id: string; perms: string[] | null }[]>`
    SELECT tg_user_id, perms FROM staff`;
  const ids = rows.map((r) => Number(r.tg_user_id));
  setStaffIds(ids, new Map(rows.map((r) => [Number(r.tg_user_id), permsFromRow(r.perms)])));
  return ids;
}

/**
 * Load managers now and keep them fresh (another instance may change them).
 * The cache is per process, so every process refreshes its own: under a
 * shared job lock only one instance did, and the other kept stale rights (or
 * none at all) during a rolling deploy.
 */
export function startStaffSync(): Promise<number[]> {
  if (timer || !dbAvailable()) return Promise.resolve([]);
  const initialLoad = refreshStaff().catch((e) => {
    console.error("[staff] load failed:", e);
    return [];
  });
  timer = setInterval(() => {
    void refreshStaff().catch((e) => console.error("[staff] refresh failed:", e));
  }, 60_000);
  timer.unref?.();
  return initialLoad;
}

/** A Postgres array literal; the permission names are plain identifiers. */
const pgPerms = (perms: readonly StaffPerm[]) => `{${normalizePerms(perms).join(",")}}`;

const permsFromRow = (perms: string[] | null): StaffPerm[] =>
  perms === null ? [...DEFAULT_STAFF_PERMS] : normalizePerms(perms);

export async function listStaff(): Promise<StaffMember[]> {
  await ensureStaff();
  const rows = await sql()<(Omit<StaffMember, "perms"> & { perms: string[] | null })[]>`
    SELECT * FROM staff ORDER BY created_at`;
  return rows.map((r) => ({
    ...r,
    tg_user_id: Number(r.tg_user_id),
    added_by: r.added_by === null ? null : Number(r.added_by),
    perms: permsFromRow(r.perms),
  }));
}

/** A one-time invitation token, valid for a day. Only owners may create one. */
export async function createInvite(
  ownerId: number,
  perms: readonly StaffPerm[] = DEFAULT_STAFF_PERMS,
): Promise<string> {
  if (!isOwnerId(ownerId)) throw new Error("FORBIDDEN");
  await ensureStaff();
  const token = crypto.randomBytes(18).toString("base64url");
  await sql()`
    INSERT INTO staff_invites (token, created_by, expires_at, perms)
    VALUES (${token}, ${ownerId}, now() + ${INVITE_TTL_HOURS}::int * interval '1 hour',
            ${pgPerms(perms)}::text[])`;
  return token;
}

/** The owner adds a manager directly by Telegram id (or updates their name). */
/** After a change of managers: reload here and in the other server processes. */
async function staffChanged(): Promise<void> {
  await refreshStaff();
  broadcast("staff-changed");
}
onBroadcast("staff-changed", () => {
  void refreshStaff().catch((e) => console.error("[staff] refresh failed:", e));
});

export async function addStaff(
  ownerId: number,
  member: { id: number; name: string; perms: readonly StaffPerm[] },
): Promise<"added" | "updated" | "owner"> {
  if (!isOwnerId(ownerId)) throw new Error("FORBIDDEN");
  if (isOwnerId(member.id)) return "owner";
  await ensureStaff();
  const [row] = await sql()<{ inserted: boolean }[]>`
    INSERT INTO staff (tg_user_id, name, added_by, perms)
    VALUES (${member.id}, ${member.name.slice(0, 120)}, ${ownerId}, ${pgPerms(member.perms)}::text[])
    ON CONFLICT (tg_user_id) DO UPDATE
      SET perms = EXCLUDED.perms,
          name = CASE WHEN EXCLUDED.name = '' THEN staff.name ELSE EXCLUDED.name END
    RETURNING (xmax = 0) AS inserted`;
  await staffChanged();
  return row?.inserted ? "added" : "updated";
}

/** Replace a manager's permissions. False when there is no such manager. */
export async function setStaffPerms(
  tgUserId: number,
  perms: readonly StaffPerm[],
): Promise<boolean> {
  await ensureStaff();
  const rows = await sql()`
    UPDATE staff SET perms = ${pgPerms(perms)}::text[] WHERE tg_user_id = ${tgUserId}
    RETURNING tg_user_id`;
  await staffChanged();
  return rows.length > 0;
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
  const [inv] = await s<{ created_by: string; perms: string[] | null }[]>`
    UPDATE staff_invites SET used_by = ${user.id}, used_at = now()
    WHERE token = ${token} AND used_by IS NULL AND expires_at > now()
    RETURNING created_by, perms`;
  if (!inv) {
    const [mine] = await s`SELECT 1 FROM staff WHERE tg_user_id = ${user.id}`;
    return { ok: false, reason: mine ? "already" : "invalid" };
  }
  const invitedBy = Number(inv.created_by);
  await s`
    INSERT INTO staff (tg_user_id, name, added_by, perms)
    VALUES (${user.id}, ${user.name.slice(0, 120)}, ${invitedBy}, ${pgPerms(permsFromRow(inv.perms))}::text[])
    ON CONFLICT (tg_user_id) DO UPDATE SET name = EXCLUDED.name, perms = EXCLUDED.perms`;
  await staffChanged();
  return { ok: true, invitedBy };
}

export async function removeStaff(tgUserId: number): Promise<boolean> {
  await ensureStaff();
  const rows = await sql()`DELETE FROM staff WHERE tg_user_id = ${tgUserId} RETURNING tg_user_id`;
  await staffChanged();
  return rows.length > 0;
}

/** Unused invitation links that still work. */
export async function pendingInvites(): Promise<number> {
  await ensureStaff();
  const [r] = await sql()<{ n: number }[]>`
    SELECT count(*)::int AS n FROM staff_invites WHERE used_by IS NULL AND expires_at > now()`;
  return r?.n ?? 0;
}

/** Owners only from here on: every manager removed, every open invitation voided. */
export async function revokeAllStaff(): Promise<{ removed: number; invites: number }> {
  await ensureStaff();
  const s = sql();
  const removed = await s`DELETE FROM staff RETURNING tg_user_id`;
  const invites = await s`
    UPDATE staff_invites SET expires_at = now()
    WHERE used_by IS NULL AND expires_at > now() RETURNING token`;
  await staffChanged();
  return { removed: removed.length, invites: invites.length };
}

export const staffInviteLink = (bot: string, token: string) =>
  `https://t.me/${bot}?start=staff_${token}`;
