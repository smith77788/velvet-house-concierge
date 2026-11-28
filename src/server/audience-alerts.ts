import { dbAvailable, ensureSchema, getSettings, sql } from "./db";
import { channelChatId } from "./channel";
import { escapeHtml } from "./html";
import { retryInBackground, SendError } from "./send-retry";

export const AUDIENCE_CHANNEL = "audience_alert_channel";
type Person = {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  is_bot?: boolean;
};
export type AudienceEvent =
  | { kind: "bot"; user: Person; botUsername: string }
  | {
      kind: "join";
      user: Person;
      channel: { id: number; title?: string; username?: string };
      date: number;
    };

export function audienceEventText(event: AudienceEvent): string {
  const user = event.user;
  const name = escapeHtml(
    [user.first_name, user.last_name].filter(Boolean).join(" ") || "Без имени",
  );
  const who = `${name}${user.username ? ` · @${escapeHtml(user.username)}` : ""}\nID: <code>${user.id}</code>`;
  return event.kind === "bot"
    ? `🆕 <b>Новый пользователь бота</b>\nБот: @${escapeHtml(event.botUsername)}\n${who}`
    : `➕ <b>Новый подписчик канала</b>\nКанал: ${escapeHtml(event.channel.title || event.channel.username || String(event.channel.id))}\n${who}`;
}

let ready: Promise<void> | undefined;
async function claimEvent(key: string): Promise<boolean> {
  ready ??= (async () => {
    await ensureSchema();
    await sql()`CREATE TABLE IF NOT EXISTS audience_alert_events (
      event_key TEXT PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
    await sql()`DELETE FROM audience_alert_events WHERE event_key LIKE 'join:%' AND created_at < now() - interval '90 days'`;
  })().catch((e) => {
    ready = undefined;
    throw e;
  });
  await ready;
  const rows = await sql()`INSERT INTO audience_alert_events (event_key) VALUES (${key})
    ON CONFLICT DO NOTHING RETURNING event_key`;
  return rows.length > 0;
}

/** Opt-in service channel. Personal manager notifications remain independent. */
export async function notifyAudienceEvent(event: AudienceEvent): Promise<void> {
  if (!dbAvailable() || event.user.is_bot) return;
  const destination = channelChatId((await getSettings())[AUDIENCE_CHANNEL]);
  const token = process.env.BOT_TOKEN?.trim();
  if (!destination || !token) return;
  if (
    event.kind === "join" &&
    [String(event.channel.id), `@${event.channel.username ?? ""}`].some(
      (id) => id.toLowerCase() === destination.toLowerCase(),
    )
  )
    return;
  const key =
    event.kind === "bot"
      ? `bot:${event.user.id}`
      : `join:${event.channel.id}:${event.user.id}:${event.date}`;
  if (!(await claimEvent(key))) return;
  const send = async () => {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: destination,
        text: audienceEventText(event),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        disable_notification: true,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error_code?: number;
      parameters?: { retry_after?: number };
    } | null;
    if (!res.ok || !body?.ok)
      throw new SendError(
        "Audience notification failed",
        body?.error_code ?? res.status,
        body?.parameters?.retry_after,
      );
  };
  try {
    await send();
  } catch (e) {
    retryInBackground(send, e, () =>
      console.warn("[audience-alerts] delivery failed; check service channel and bot permissions"),
    );
  }
}
