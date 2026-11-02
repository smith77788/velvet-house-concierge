import { dbAvailable, sql } from "./db";
import { addEvent, audit, ensureCrmSchema, actorName } from "./crm";
import { isBannedId, isOwnerId, adminIds, setBannedIds } from "./telegram-auth";
import { broadcast, onBroadcast } from "./cluster-ipc";

// Full block of a guest. One decision, held in one place: the client card's
// status «Чёрный список» (clients.status = 'blocked'). A blocked person:
// • gets no answers from the bot: commands, buttons, payments and messages
//   stop at the door (src/bot/ban-gate.ts);
// • is not recognised by the Mini App or the website: their signed launch data
//   and website session no longer sign them in (src/server/telegram-auth.ts),
//   the app shows one quiet «access closed» screen;
// • cannot send a request or «Узнать стоимость».
// The softer stop list (src/server/client-stoplist.ts) stays for cases where
// the agency only wants a warning on the request card.
//
// The ids are cached in every server process (like the managers) so each
// synchronous sign-in check sees a block without a database round trip.

export const BAN_STATUS = "blocked";

let timer: ReturnType<typeof setInterval> | null = null;

/** Reload the blocked ids into this process's cache. */
export async function refreshBans(): Promise<number> {
  if (!dbAvailable()) return 0;
  await ensureCrmSchema();
  const rows = await sql()<{ tg_user_id: string }[]>`
    SELECT tg_user_id FROM clients
    WHERE status = ${BAN_STATUS} AND tg_user_id IS NOT NULL`;
  setBannedIds(rows.map((r) => Number(r.tg_user_id)));
  return rows.length;
}

/** Load blocks now and keep them fresh (another process may change them). */
export function startBanSync(): Promise<number> {
  if (timer || !dbAvailable()) return Promise.resolve(0);
  const first = refreshBans().catch((e) => {
    console.error("[ban] load failed:", e);
    return 0;
  });
  timer = setInterval(() => {
    void refreshBans().catch((e) => console.error("[ban] refresh failed:", e));
  }, 60_000);
  timer.unref?.();
  return first;
}

/** After any status change: every process sees it at once. */
export async function bansChanged(): Promise<void> {
  await refreshBans().catch((e) => console.error("[ban] refresh failed:", e));
  broadcast("bans-changed");
}
onBroadcast("bans-changed", () => {
  void refreshBans().catch((e) => console.error("[ban] refresh failed:", e));
});

type Actor = { id?: number; username?: string; first_name?: string } | null;

export type BanResult =
  | { ok: true; clientId: string; changed: boolean }
  | { ok: false; reason: "staff" | "no_db" | "bad_id" };

/**
 * Block (or unblock) a Telegram user. A person who never wrote to the bot still
 * gets a card, so the block holds the moment they appear.
 */
export async function setBanByTg(
  tgUserId: number,
  banned: boolean,
  actor: Actor,
  reason = "",
): Promise<BanResult> {
  if (!Number.isSafeInteger(tgUserId) || tgUserId <= 0) return { ok: false, reason: "bad_id" };
  if (banned && (isOwnerId(tgUserId) || adminIds().includes(tgUserId)))
    return { ok: false, reason: "staff" };
  if (!dbAvailable()) return { ok: false, reason: "no_db" };
  await ensureCrmSchema();
  const s = sql();
  let [row] = await s<{ id: string; status: string }[]>`
    SELECT id, status FROM clients WHERE tg_user_id = ${tgUserId}`;
  if (!row && !banned) return { ok: true, clientId: "", changed: false };
  if (!row) {
    [row] = await s<{ id: string; status: string }[]>`
      INSERT INTO clients (tg_user_id, display_name, source, status)
      VALUES (${tgUserId}, ${`Telegram ${tgUserId}`}, 'блокировка', ${BAN_STATUS})
      ON CONFLICT (tg_user_id) DO UPDATE SET status = EXCLUDED.status
      RETURNING id, 'new' AS status`;
  }
  return applyBan(row.id, row.status, banned, actor, reason);
}

/** Block (or unblock) by client card id. */
export async function setBanByClient(
  clientId: string,
  banned: boolean,
  actor: Actor,
  reason = "",
): Promise<BanResult> {
  if (!dbAvailable()) return { ok: false, reason: "no_db" };
  await ensureCrmSchema();
  const [row] = await sql()<{ id: string; status: string; tg_user_id: string | null }[]>`
    SELECT id, status, tg_user_id FROM clients WHERE id = ${clientId}`;
  if (!row) return { ok: false, reason: "bad_id" };
  const tg = row.tg_user_id ? Number(row.tg_user_id) : 0;
  if (banned && tg && (isOwnerId(tg) || adminIds().includes(tg)))
    return { ok: false, reason: "staff" };
  return applyBan(row.id, row.status, banned, actor, reason);
}

async function applyBan(
  clientId: string,
  status: string,
  banned: boolean,
  actor: Actor,
  reason: string,
): Promise<BanResult> {
  const was = status === BAN_STATUS;
  const s = sql();
  // Unblocked guests come back as «Пауза»: a manager decides what is next.
  await s`UPDATE clients SET status = ${banned ? BAN_STATUS : "paused"}, updated_at = now()
    WHERE id = ${clientId} AND (status = ${BAN_STATUS}) = ${!banned}`;
  const why = reason.trim().slice(0, 300);
  if (was !== banned) {
    await addEvent(
      clientId,
      banned ? "banned" : "unbanned",
      banned ? `⛔ Заблокирован полностью${why ? `: ${why}` : ""}` : "✓ Блокировка снята",
      actorName(actor),
    ).catch(() => {});
    await audit(
      actor,
      banned ? "client_ban" : "client_unban",
      `${clientId}${why ? ` · ${why}` : ""}`,
    );
  }
  await bansChanged();
  return { ok: true, clientId, changed: was !== banned };
}

export { isBannedId };
