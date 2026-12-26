import { dbAvailable, getSettings, sql } from "./db";
import { getCity } from "@/lib/cities";
import { priceGuideLabel, priceGuideOf } from "@/lib/price-guide";
import { plainBrandName } from "@/lib/brand-name";
import { BRAND } from "@/lib/site";
import type { ReplyContext } from "@/lib/reply-templates";
import { addEvent, ensureCrmSchema, upsertTelegramClient, type TgProfile } from "./crm";
import { noteBotSend } from "./vanish";
import { quietBody } from "./quiet";

// Dialog archive: every message between a client and the managers goes
// through the bot and is stored here, so the conversation stays available in
// the client card even if someone clears the Telegram chat. Clients are told
// about it in the privacy terms.

export type StoredMessage = {
  clientId: string;
  direction: "in" | "out";
  text: string;
  media?: string | null;
  fileId?: string | null;
  tgMessageId?: number | null;
  author?: string | null;
  delivered?: boolean;
  botId?: number | null;
};

/** A delivered message a person on the team wrote (not the bot or the CRM's own). */
export function isManagerAnswer(m: Pick<StoredMessage, "direction" | "author" | "delivered">) {
  return (
    m.direction === "out" &&
    m.delivered !== false &&
    !!m.author &&
    !["бот", "CRM", "система"].includes(m.author)
  );
}

export async function storeMessage(m: StoredMessage): Promise<boolean> {
  await ensureCrmSchema();
  const s = sql();
  const inserted = await s`INSERT INTO client_messages ${s({
    client_id: m.clientId,
    direction: m.direction,
    text: m.text.slice(0, 8000),
    media: m.media ?? null,
    file_id: m.fileId ?? null,
    tg_message_id: m.tgMessageId ?? null,
    author: m.author ?? null,
    delivered: m.delivered ?? true,
    bot_id: m.botId ?? null,
    // A manager's reply means the conversation has been read.
    read_at: m.direction === "out" ? new Date() : null,
  })} ON CONFLICT DO NOTHING RETURNING id`;
  if (inserted.length === 0) return false;
  if (m.direction === "out" && m.delivered !== false) {
    await s`UPDATE client_messages SET read_at = now()
      WHERE client_id = ${m.clientId} AND direction = 'in' AND read_at IS NULL`;
    // A manager answering the guest takes their new requests into work, so
    // nobody has to press «В работу» by hand.
    if (isManagerAnswer(m))
      await s`UPDATE leads SET status = 'in_progress'
        WHERE client_id = ${m.clientId} AND status = 'new'`;
  } else if (m.direction === "in")
    await s`UPDATE clients SET last_seen_at = now() WHERE id = ${m.clientId}`;
  return true;
}

/** Store a message the guest sent to the bot; returns their client id. */
export async function storeIncoming(
  from: TgProfile,
  msg: { text: string; media: string | null; fileId: string | null; messageId: number },
): Promise<string> {
  const clientId = await upsertTelegramClient(from, "бот");
  await storeMessage({
    clientId,
    direction: "in",
    text: msg.text,
    media: msg.media,
    fileId: msg.fileId,
    tgMessageId: msg.messageId,
  });
  return clientId;
}

/**
 * The guest's client id when the concierge received this message of theirs
 * (so an edit of it is worth passing on); null for messages that went
 * elsewhere (a model chat, a form answer) or were never stored.
 */
export async function relayedIncoming(tgUserId: number, messageId: number): Promise<string | null> {
  await ensureCrmSchema();
  const [r] = await sql()<{ client_id: string }[]>`
    SELECT m.client_id FROM client_messages m JOIN clients c ON c.id = m.client_id
    WHERE c.tg_user_id = ${tgUserId} AND m.direction = 'in' AND m.tg_message_id = ${messageId}
    LIMIT 1`;
  return r?.client_id ?? null;
}

/** Store a message composed in the signed-in Mini App. A small server-side
 * limit keeps the concierge inbox useful even if a client retries rapidly. */
export type StoreClientMessageResult =
  { ok: true; duplicate?: boolean } | { ok: false; reason: "RATE_LIMIT" };

const recentClientMessageKeys = new Map<string, number>();
const CLIENT_MESSAGE_KEY_TTL_MS = 10 * 60 * 1000;

export async function storeClientMessage(
  clientId: string,
  text: string,
  idempotencyKey?: string,
): Promise<StoreClientMessageResult> {
  if (idempotencyKey) {
    const now = Date.now();
    for (const [key, expiresAt] of recentClientMessageKeys) {
      if (expiresAt <= now) recentClientMessageKeys.delete(key);
    }
    const key = `${clientId}:${idempotencyKey}`;
    if (recentClientMessageKeys.has(key)) return { ok: true, duplicate: true };
  }
  await ensureCrmSchema();
  const s = sql();
  const [recent] = await s<{ count: number }[]>`
    SELECT COUNT(*)::int AS count FROM client_messages
    WHERE client_id = ${clientId} AND direction = 'in'
      AND created_at > now() - interval '1 minute'`;
  if ((recent?.count ?? 0) >= 5) return { ok: false, reason: "RATE_LIMIT" };
  await storeMessage({ clientId, direction: "in", text });
  if (idempotencyKey)
    recentClientMessageKeys.set(
      `${clientId}:${idempotencyKey}`,
      Date.now() + CLIENT_MESSAGE_KEY_TTL_MS,
    );
  return { ok: true };
}

/** Log what the bot itself told a client (confirmations, status updates). Best effort. */
export async function logBotMessage(
  tgUserId: number,
  text: string,
  delivered = true,
): Promise<void> {
  if (!dbAvailable()) return;
  try {
    await ensureCrmSchema();
    const [c] = await sql()<
      { id: string }[]
    >`SELECT id FROM clients WHERE tg_user_id = ${tgUserId}`;
    if (c)
      await sql()`INSERT INTO client_messages ${sql()({
        client_id: c.id,
        direction: "out",
        text: text.slice(0, 8000),
        author: "бот",
        delivered,
        read_at: new Date(),
      })}`;
  } catch (e) {
    console.error("[dialogs] bot message log failed:", e);
  }
}

export async function rememberRelay(adminChatId: number, adminMessageId: number, clientId: string) {
  await ensureCrmSchema();
  await sql()`INSERT INTO message_relay ${sql()({
    admin_chat_id: adminChatId,
    admin_message_id: adminMessageId,
    client_id: clientId,
  })} ON CONFLICT DO NOTHING`;
}

/** Which client an admin-side relayed message belongs to (for replies). */
export async function clientForRelay(
  adminChatId: number,
  adminMessageId: number,
): Promise<{ id: string; tg_user_id: number | null; display_name: string } | null> {
  await ensureCrmSchema();
  const [r] = await sql()<{ id: string; tg_user_id: number | null; display_name: string }[]>`
    SELECT c.id, c.tg_user_id, c.display_name FROM message_relay r
    JOIN clients c ON c.id = r.client_id
    WHERE r.admin_chat_id = ${adminChatId} AND r.admin_message_id = ${adminMessageId}`;
  return r ?? null;
}

export async function clientBrief(clientId: string): Promise<{
  id: string;
  tg_user_id: number | null;
  tg_username: string | null;
  display_name: string;
  leads: number;
  status: string;
  direct_allowed_at: string | null;
  manager_id: number | null;
} | null> {
  await ensureCrmSchema();
  const [r] = await sql()<
    {
      id: string;
      tg_user_id: number | null;
      tg_username: string | null;
      display_name: string;
      leads: number;
      status: string;
      direct_allowed_at: string | null;
      manager_id: number | null;
    }[]
  >`
    SELECT c.id, c.tg_user_id, c.tg_username, c.display_name, c.status, c.direct_allowed_at,
      c.manager_id,
      (SELECT COUNT(*)::int FROM leads WHERE client_id = c.id) AS leads
    FROM clients c WHERE c.id = ${clientId}`;
  return r ?? null;
}

export async function markRead(clientId: string): Promise<void> {
  await ensureCrmSchema();
  await sql()`UPDATE client_messages SET read_at = now()
    WHERE client_id = ${clientId} AND direction = 'in' AND read_at IS NULL`;
}

/** Whether the guest was told "your message reached the concierge" recently. */
export async function ackedRecently(clientId: string, hours = 6): Promise<boolean> {
  const [r] = await sql()<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM client_messages
    WHERE client_id = ${clientId} AND direction = 'out'
      AND created_at > now() - make_interval(hours => ${hours}::int)`;
  return r.n > 0;
}

export async function allowDirect(clientId: string, by: string): Promise<void> {
  await ensureCrmSchema();
  await sql()`UPDATE clients SET direct_allowed_at = now(), direct_allowed_by = ${by} WHERE id = ${clientId}`;
  await addEvent(clientId, "direct_allowed", "Менеджер разрешил личный диалог", by);
}

/** Send a text to a client through the Bot API and archive it. */
export async function sendToClient(
  clientId: string,
  text: string,
  author: string,
  options: { operatorChoices?: boolean } = {},
): Promise<{ ok: boolean; reason?: string }> {
  const c = await clientBrief(clientId);
  if (!c?.tg_user_id)
    return { ok: false, reason: "У клиента нет Telegram — написать через бота нельзя" };
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) return { ok: false, reason: "BOT_TOKEN не задан" };
  const markup = options.operatorChoices
    ? await Promise.all([import("@/bot/client-choices"), import("@/bot/guest-lang")]).then(
        async ([{ replyKeyboardFor }, { storedGuestLang }]) =>
          replyKeyboardFor(clientId, await storedGuestLang(Number(c.tg_user_id)), undefined, text),
      )
    : undefined;
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(
      quietBody("sendMessage", {
        chat_id: Number(c.tg_user_id),
        text,
        ...(markup ? { reply_markup: markup } : {}),
      }),
    ),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  const ok = !!res?.ok;
  let messageId: number | null = null;
  if (ok) {
    const body = (await res!.json().catch(() => null)) as {
      result?: { message_id?: number };
    } | null;
    messageId = body?.result?.message_id ?? null;
    noteBotSend("sendMessage", c.tg_user_id, body?.result);
  }
  await storeMessage({
    clientId,
    direction: "out",
    text,
    author,
    delivered: ok,
    tgMessageId: messageId,
  });
  if (!ok)
    return {
      ok: false,
      reason:
        res?.status === 403
          ? "Клиент остановил бота — сообщение сохранено, но не доставлено"
          : "Telegram не принял сообщение — сохранено, но не доставлено",
    };
  return { ok: true };
}

/**
 * What a reply template may name about this client: their name, and the
 * profile, city, date and price guide of their latest request (an open one
 * first). Unknown details stay empty; the template drops those parts.
 */
export async function replyContext(clientId: string): Promise<ReplyContext> {
  await ensureCrmSchema();
  const s = sql();
  const [c] = await s<{ display_name: string | null }[]>`
    SELECT display_name FROM clients WHERE id = ${clientId}`;
  const [lead] = await s<
    {
      profile_name: string | null;
      city: string | null;
      date: string | null;
      price_from: number | null;
      price_currency: string | null;
      price_unit: string | null;
    }[]
  >`
    SELECT l.profile_name, l.city, l.date, p.price_from, p.price_currency, p.price_unit
    FROM leads l LEFT JOIN profiles p ON p.id = l.profile_id
    WHERE l.client_id = ${clientId}
    ORDER BY (l.status <> 'closed') DESC, l.created_at DESC LIMIT 1`;
  const settings = await getSettings().catch(() => ({}) as Record<string, string>);
  const guide = lead ? priceGuideOf(lead.price_from, lead.price_currency, lead.price_unit) : null;
  return {
    name: c?.display_name?.trim().split(/\s+/)[0] || null,
    profile: lead?.profile_name ?? null,
    city: lead?.city ? (getCity(lead.city)?.ru ?? lead.city) : null,
    date: lead?.date ?? null,
    price: guide ? priceGuideLabel(guide, "ru") : null,
    brand: plainBrandName(settings.brand_name?.trim() || BRAND.name),
  };
}
