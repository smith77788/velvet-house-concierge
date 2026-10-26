import { dbAvailable, getSettings, sql } from "./db";
import { ensureClubSchema } from "./club";
import { ensureCrmSchema } from "./crm";
import { escapeHtml as esc } from "./inquiry";
import { adminIds } from "./telegram-auth";
import { viewedProfiles } from "./warm-signals";

// Evening summary about the guests who started the bot in the last day: how
// many got a manager's word, looked at profiles, sent a request or opened
// access, and who among the last days' newcomers still waits for a manager.
// Sent at DIGEST_HOUR agency time, when there is still time to write to them.
// Off with /set newcomer_digest 0.

export const DIGEST_HOUR = 19;
export const DIGEST_SETTING = "newcomer_digest";
/** Newcomers of this many days can be listed as waiting for a manager. */
export const WAITING_DAYS = 3;
export const WAITING_SHOWN = 6;

export async function newcomerDigestEnabled(): Promise<boolean> {
  const s = await getSettings().catch(() => ({}) as Record<string, string>);
  return (s[DIGEST_SETTING] ?? "").trim() !== "0";
}

export type NewcomerDigest = {
  started: number;
  answered: number;
  looked: number;
  requested: number;
  withAccess: number;
  waiting: { clientId: string; name: string; viewed: string[] }[];
};

export async function getNewcomerDigest(): Promise<NewcomerDigest | null> {
  if (!dbAvailable()) return null;
  await ensureCrmSchema();
  await ensureClubSchema();
  const s = sql();
  const admins = adminIds();
  const notAdmin = s`NOT (c.tg_user_id = ANY(${admins.length ? admins : [0]}::bigint[]))`;
  const [t] = await s<
    { started: number; answered: number; looked: number; requested: number; with_access: number }[]
  >`
    SELECT COUNT(*)::int AS started,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM client_messages m
        WHERE m.client_id = c.id AND m.direction = 'out' AND m.author IS NOT NULL))::int AS answered,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM client_events e
        WHERE e.client_id = c.id AND e.kind IN ('app_open', 'profile_view')))::int AS looked,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM leads l
        WHERE l.client_id = c.id OR l.tg_user_id = c.tg_user_id))::int AS requested,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM club_access a
        WHERE a.tg_user_id = c.tg_user_id AND a.expires_at > now()))::int AS with_access
    FROM clients c
    WHERE c.bot_started_at > now() - interval '24 hours' AND ${notAdmin}`;
  // Waiting: showed interest, no request, no manager's word, still reachable.
  const rows = await s<{ id: string; display_name: string; tg_username: string | null }[]>`
    SELECT c.id, c.display_name, c.tg_username
    FROM clients c
    WHERE c.bot_started_at > now() - make_interval(days => ${WAITING_DAYS})
      AND c.bot_blocked_at IS NULL AND c.status <> 'blocked' AND ${notAdmin}
      AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.client_id = c.id OR l.tg_user_id = c.tg_user_id)
      AND NOT EXISTS (SELECT 1 FROM client_messages m
        WHERE m.client_id = c.id AND m.direction = 'out' AND m.author IS NOT NULL)
      AND EXISTS (SELECT 1 FROM client_events e
        WHERE e.client_id = c.id AND e.kind IN ('app_open', 'profile_view', 'bot_message'))
    ORDER BY (SELECT MAX(e.created_at) FROM client_events e WHERE e.client_id = c.id) DESC
    LIMIT ${WAITING_SHOWN}`;
  const waiting = [];
  for (const r of rows) {
    const views = await s<{ summary: string }[]>`
      SELECT summary FROM client_events WHERE client_id = ${r.id} AND kind = 'profile_view'
      ORDER BY created_at DESC LIMIT 20`;
    waiting.push({
      clientId: r.id,
      name: r.display_name || (r.tg_username ? `@${r.tg_username}` : "клиент"),
      viewed: viewedProfiles(views.map((v) => v.summary)),
    });
  }
  return {
    started: t.started,
    answered: t.answered,
    looked: t.looked,
    requested: t.requested,
    withAccess: t.with_access,
    waiting,
  };
}

/** The summary text, or null when there is nothing to report. */
export function newcomerDigestText(d: NewcomerDigest): string | null {
  if (!d.started && !d.waiting.length) return null;
  const lines = [
    "🌱 <b>Новички за сутки</b>",
    `Пришли в бот: <b>${d.started}</b>`,
    `Смотрели анкеты или приложение: ${d.looked}`,
    `Получили ответ менеджера: ${d.answered}`,
    `Отправили заявку: ${d.requested}`,
    `С открытым доступом: ${d.withAccess}`,
  ];
  if (d.started && d.answered < d.looked)
    lines.push(`<i>Без слова менеджера осталось ${d.looked - d.answered} из тех, кто смотрел.</i>`);
  if (d.waiting.length) {
    lines.push("", "<b>Ждут вашего сообщения</b> (интерес был, заявки и ответа нет):");
    for (const w of d.waiting)
      lines.push(
        `• ${esc(w.name)}${w.viewed.length ? ` · смотрел ${esc(w.viewed.slice(0, 2).join(", "))}` : ""}`,
      );
    lines.push("", "<i>Нажмите на имя, чтобы открыть чат и написать.</i>");
  }
  return lines.join("\n");
}

export function newcomerDigestKeyboard(d: NewcomerDigest) {
  if (!d.waiting.length) return undefined;
  return {
    inline_keyboard: d.waiting.map((w) => [
      { text: `💬 ${w.name}`.slice(0, 60), callback_data: `inbox:show:${w.clientId}` },
      { text: "🤝 Помочь", callback_data: `nu:help:${w.clientId}` },
    ]),
  };
}
