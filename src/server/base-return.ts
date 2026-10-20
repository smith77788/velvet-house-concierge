import { randomBytes } from "node:crypto";
import type { Api } from "grammy";
import { InlineKeyboard } from "grammy";
import { dbAvailable, sql } from "./db";
import { addEvent, ensureCrmSchema } from "./crm";
import { escapeHtml, notifyAdmins } from "./inquiry";
import { identitiesBlocked } from "./outreach-guard";
import { webAppUrl } from "./webapp-url";

// «Именной ключ»: bringing back people from the agency's own base (phones and
// @usernames) without ads and without breaking Telegram's rules.
//
// A bot cannot write first to someone who never opened it, and mass messages
// from a personal account get it banned. So every person gets a personal
// one-person link (t.me/<bot>?start=hi_<token>) delivered only where it is
// allowed:
//   bot     – people who opened this bot before: the bot may write to them.
//             The owner presses the button; a daily cap keeps it calm.
//   manual  – everyone else: a manager sends it from their own Telegram, a
//             few dozen a day, as one person writing to a client they know.
//             The panel prepares the text and opens the chat.
// Opening the link greets the person (by name when Telegram confirms it is
// them), tells the managers at once and is counted through to request and
// payment. «Не писать мне» or a manager's «Отказ» ends it for good.

export const INVITE_PREFIX = "hi_";
export const INVITE_RE = /^hi_([A-Za-z0-9_-]{12,32})$/;
/** Daily caps: the bot path and one manager's personal messages. */
export const BOT_DAILY = 150;
export const MANUAL_DAILY = 25;
/** A person is offered again no sooner than this. */
export const REPEAT_DAYS = 60;
/** Someone active in the bot lately needs no reminder. */
export const ACTIVE_DAYS = 14;

export type InviteChannel = "bot" | "manual";

let _ready: Promise<void> | null = null;

export function ensureBaseReturnSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureCrmSchema();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS base_invites (
        id BIGSERIAL PRIMARY KEY,
        client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        token TEXT NOT NULL UNIQUE,
        channel TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        sent_at TIMESTAMPTZ,
        sent_by TEXT,
        skipped_at TIMESTAMPTZ,
        declined_at TIMESTAMPTZ,
        opened_at TIMESTAMPTZ,
        opened_tg_user_id BIGINT,
        failed TEXT
      )`;
    await s`CREATE INDEX IF NOT EXISTS idx_base_invites_client ON base_invites(client_id, created_at DESC)`;
    // The welcome series' opt-out is honoured too; make sure its table exists.
    await s`
      CREATE TABLE IF NOT EXISTS welcome_series (
        tg_user_id BIGINT PRIMARY KEY,
        step INT NOT NULL DEFAULT 0,
        last_sent_at TIMESTAMPTZ,
        stopped_at TIMESTAMPTZ
      )`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

export function inviteLink(botUsername: string | null | undefined, token: string): string | null {
  const bot = (botUsername ?? "").replace(/^@/, "").trim();
  return bot ? `https://t.me/${bot}?start=${INVITE_PREFIX}${token}` : null;
}

const firstNameOf = (name: string) => name.trim().split(/\s+/)[0] ?? "";

/** The personal message a manager sends from their own Telegram. */
export function manualText(o: { name: string; manager: string; link: string }): string {
  const hello = firstNameOf(o.name) ? `Здравствуйте, ${firstNameOf(o.name)}!` : "Здравствуйте!";
  const me = o.manager.trim() ? `Это ${o.manager.trim()} из Trump Curves.` : "Это Trump Curves.";
  return (
    `${hello} ${me} Мы обновили сервис: только проверенные анкеты, ответ за несколько минут, ` +
    `всё строго конфиденциально. Для вас личный вход, он откроется прямо в Telegram:\n${o.link}\n\n` +
    `Если неактуально, просто ответьте «нет», и я больше не напишу.`
  );
}

const BOT_TEXT = {
  ru: {
    body: (n: string) =>
      `${n ? `Здравствуйте, ${escapeHtml(n)}.` : "Здравствуйте."} Мы обновили <b>Trump Curves</b>: ` +
      `только проверенные анкеты, ответ менеджера за несколько минут, всё строго конфиденциально.\n\n` +
      `Ниже ваш личный вход. Если такие сообщения не нужны, нажмите «Не писать мне», и мы больше не напишем.`,
    open: "✦ Мой личный вход",
    stop: "Не писать мне",
  },
  en: {
    body: (n: string) =>
      `${n ? `Hello, ${escapeHtml(n)}.` : "Hello."} <b>Trump Curves</b> has been renewed: ` +
      `verified profiles only, a manager answers within minutes, everything stays confidential.\n\n` +
      `Your personal entrance is below. If you prefer not to get such messages, tap “Don’t write to me”.`,
    open: "✦ My personal entrance",
    stop: "Don’t write to me",
  },
} as const;

const textLocale = (lang: string | null | undefined) =>
  (lang ?? "").toLowerCase().startsWith("ru") || !lang ? "ru" : "en";

export function botInvite(
  name: string,
  lang: string | null | undefined,
  link: string,
  token: string,
): { text: string; reply_markup: InlineKeyboard } {
  const t = BOT_TEXT[textLocale(lang)];
  return {
    text: t.body(firstNameOf(name)),
    reply_markup: new InlineKeyboard().url(t.open, link).row().text(t.stop, `hi_stop:${token}`),
  };
}

// ---------- who may be offered ----------

type Candidate = {
  id: string;
  display_name: string;
  first_name: string | null;
  tg_user_id: string | null;
  tg_username: string | null;
  phones: string[];
  emails: string[];
  language_code: string | null;
  city: string;
};

/**
 * People of the base who may get a personal link now, best first: past
 * clients with requests before cold imports. Never: stopped the bot, said
 * «не писать» (here, in the welcome series or on the stop list), offered in
 * the last REPEAT_DAYS days, active lately, or with a request in progress.
 */
async function candidates(
  channel: InviteChannel,
  limit: number,
  checkStopList = true,
): Promise<Candidate[]> {
  const s = sql();
  const rows = await s<(Candidate & { leads: number })[]>`
    SELECT c.id, c.display_name, c.first_name, c.tg_user_id::text, c.tg_username, c.phones,
      c.emails, c.language_code, c.city,
      (SELECT COUNT(*)::int FROM leads l WHERE l.tg_user_id = c.tg_user_id
        OR (c.tg_username <> '' AND lower(l.tg_username) = lower(c.tg_username))) AS leads
    FROM clients c
    WHERE c.bot_blocked_at IS NULL
      AND ${
        channel === "bot"
          ? s`c.tg_user_id IS NOT NULL AND c.bot_started_at IS NOT NULL`
          : s`NOT (c.tg_user_id IS NOT NULL AND c.bot_started_at IS NOT NULL)
              AND (COALESCE(c.tg_username, '') <> '' OR cardinality(c.phones) > 0)`
      }
      AND (c.bot_started_at IS NULL OR c.last_seen_at < now() - make_interval(days => ${ACTIVE_DAYS}))
      AND NOT EXISTS (SELECT 1 FROM base_invites i WHERE i.client_id = c.id
        AND (i.declined_at IS NOT NULL
          OR i.created_at > now() - make_interval(days => ${REPEAT_DAYS})))
      AND NOT EXISTS (SELECT 1 FROM welcome_series w
        WHERE w.tg_user_id = c.tg_user_id AND w.stopped_at IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.tg_user_id = c.tg_user_id
        AND l.status IN ('new', 'in_progress'))
    ORDER BY leads DESC, c.last_seen_at DESC
    LIMIT ${limit * 3}`;
  if (!checkStopList) return rows.slice(0, limit);
  const out: Candidate[] = [];
  for (const r of rows) {
    if (out.length >= limit) break;
    const blocked = await identitiesBlocked(
      { tgUserId: r.tg_user_id ? Number(r.tg_user_id) : null, phones: r.phones, emails: r.emails },
      "unsolicited",
    ).catch(() => true);
    if (!blocked) out.push(r);
  }
  return out;
}

export async function eligibleCounts(): Promise<{ bot: number; manual: number }> {
  if (!dbAvailable()) return { bot: 0, manual: 0 };
  await ensureBaseReturnSchema();
  // An estimate for the panel: the stop list is checked person by person
  // only when someone is actually offered.
  const [bot, manual] = await Promise.all([
    candidates("bot", 10_000, false),
    candidates("manual", 10_000, false),
  ]);
  return { bot: bot.length, manual: manual.length };
}

async function sentToday(channel: InviteChannel, by: string | null = null): Promise<number> {
  const [r] = await sql()<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM base_invites
    WHERE channel = ${channel} AND created_at > date_trunc('day', now())
      AND skipped_at IS NULL AND (${by}::text IS NULL OR sent_by = ${by})`;
  return r?.n ?? 0;
}

async function createInvite(clientId: string, channel: InviteChannel, by: string) {
  const token = randomBytes(12).toString("base64url");
  const [row] = await sql()<{ id: string; token: string }[]>`
    INSERT INTO base_invites (client_id, token, channel, sent_by)
    VALUES (${clientId}, ${token}, ${channel}, ${by}) RETURNING id::text, token`;
  return row;
}

// ---------- the manager's personal queue ----------

export type QueueItem = {
  id: string;
  clientId: string;
  name: string;
  username: string | null;
  phone: string | null;
  link: string;
  text: string;
  /** Opens the chat in the manager's Telegram, with the text typed in when possible. */
  chatUrl: string | null;
};

const USERNAME = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;

export function chatUrlFor(username: string | null, phone: string | null, text: string) {
  const u = (username ?? "").replace(/^@/, "").trim();
  if (USERNAME.test(u)) return `https://t.me/${u}?text=${encodeURIComponent(text)}`;
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length >= 10) return `https://t.me/+${digits}`;
  return null;
}

/**
 * Today's personal messages for one manager: the ones prepared and not yet
 * marked, topped up to MANUAL_DAILY. Each has its own link and ready text.
 */
export async function manualQueue(
  manager: { key: string; firstName: string },
  botUsername: string | null,
): Promise<{ items: QueueItem[]; doneToday: number; cap: number }> {
  if (!dbAvailable() || !botUsername) return { items: [], doneToday: 0, cap: MANUAL_DAILY };
  await ensureBaseReturnSchema();
  const s = sql();
  const pending = async () =>
    s<
      {
        id: string;
        token: string;
        client_id: string;
        display_name: string;
        tg_username: string | null;
        phones: string[];
      }[]
    >`
      SELECT i.id::text, i.token, i.client_id, c.display_name, c.tg_username, c.phones
      FROM base_invites i JOIN clients c ON c.id = i.client_id
      WHERE i.channel = 'manual' AND i.sent_by = ${manager.key}
        AND i.sent_at IS NULL AND i.skipped_at IS NULL AND i.declined_at IS NULL
      ORDER BY i.id`;
  let rows = await pending();
  const today = await sentToday("manual", manager.key);
  const room = MANUAL_DAILY - today;
  if (rows.length === 0 && room > 0) {
    for (const c of await candidates("manual", room))
      await createInvite(c.id, "manual", manager.key);
    rows = await pending();
  }
  const [done] = await s<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM base_invites
    WHERE channel = 'manual' AND sent_by = ${manager.key} AND sent_at > date_trunc('day', now())`;
  const items = rows.map((r) => {
    const link = inviteLink(botUsername, r.token)!;
    const name = r.display_name || "";
    const text = manualText({ name, manager: manager.firstName, link });
    const phone = r.phones[0] ?? null;
    return {
      id: r.id,
      clientId: r.client_id,
      name,
      username: r.tg_username || null,
      phone,
      link,
      text,
      chatUrl: chatUrlFor(r.tg_username, phone, text),
    };
  });
  return { items, doneToday: done?.n ?? 0, cap: MANUAL_DAILY };
}

export type Mark = "sent" | "skip" | "declined";

/** A manager marks one personal message. «Отказ» means never again. */
export async function markInvite(id: string, mark: Mark, actor: string): Promise<boolean> {
  if (!dbAvailable()) return false;
  await ensureBaseReturnSchema();
  const s = sql();
  const [row] = await s<{ client_id: string }[]>`
    UPDATE base_invites SET
      sent_at = CASE WHEN ${mark} = 'sent' THEN COALESCE(sent_at, now()) ELSE sent_at END,
      skipped_at = CASE WHEN ${mark} = 'skip' THEN now() ELSE skipped_at END,
      declined_at = CASE WHEN ${mark} = 'declined' THEN now() ELSE declined_at END
    WHERE id = ${id}::bigint AND channel = 'manual'
    RETURNING client_id`;
  if (!row) return false;
  if (mark === "sent")
    await addEvent(row.client_id, "base_invite", "Менеджер отправил личную ссылку", actor);
  if (mark === "declined") {
    await addEvent(row.client_id, "base_invite", "Попросил больше не писать", actor);
    await stopList(row.client_id);
  }
  return true;
}

async function stopList(clientId: string): Promise<void> {
  const { piiKeysReady } = await import("./marketing/pii");
  if (!piiKeysReady()) return;
  const { suppressClient } = await import("./marketing/consent");
  await suppressClient(clientId, "opt_out_button", { id: null, name: "клиент" }).catch((e) =>
    console.error("[base-return] stop list failed:", e),
  );
}

// ---------- the bot path ----------

export type BotSendResult = { sent: number; failed: number; left: number };

/**
 * The bot writes to people who opened it before, up to today's cap. Started
 * only by the owner's button. Blocked chats are marked, not retried.
 */
export async function sendBotInvites(
  api: Api,
  botUsername: string,
  actor: string,
  opts: { pauseMs?: number } = {},
): Promise<BotSendResult> {
  await ensureBaseReturnSchema();
  const room = Math.max(0, BOT_DAILY - (await sentToday("bot")));
  const list = await candidates("bot", room);
  let sent = 0;
  let failed = 0;
  const { sendToGuest } = await import("./guest-message");
  for (const c of list) {
    const inv = await createInvite(c.id, "bot", actor);
    const link = inviteLink(botUsername, inv.token)!;
    const msg = botInvite(c.first_name || c.display_name, c.language_code, link, inv.token);
    try {
      await sendToGuest(api, Number(c.tg_user_id), msg.text, {
        parse_mode: "HTML",
        reply_markup: msg.reply_markup,
      });
      await sql()`UPDATE base_invites SET sent_at = now() WHERE id = ${inv.id}::bigint`;
      await addEvent(c.id, "base_invite", "Бот отправил личную ссылку", actor);
      sent++;
    } catch (e) {
      failed++;
      const blocked = /blocked|deactivated|chat not found|403/i.test(String((e as Error)?.message));
      await sql()`UPDATE base_invites SET failed = ${blocked ? "blocked" : "error"}
        WHERE id = ${inv.id}::bigint`;
      if (blocked) await sql()`UPDATE clients SET bot_blocked_at = now() WHERE id = ${c.id}`;
    }
    if (opts.pauseMs !== 0) await new Promise((r) => setTimeout(r, opts.pauseMs ?? 120));
  }
  const left = (await candidates("bot", 10_000, false)).length;
  return { sent, failed, left };
}

/** «Не писать мне» under the bot's message. */
export async function declineByToken(token: string, tgUserId: number): Promise<boolean> {
  if (!dbAvailable()) return false;
  await ensureBaseReturnSchema();
  const [row] = await sql()<{ client_id: string }[]>`
    UPDATE base_invites i SET declined_at = COALESCE(i.declined_at, now())
    FROM clients c
    WHERE i.token = ${token} AND c.id = i.client_id AND c.tg_user_id = ${tgUserId}
    RETURNING i.client_id`;
  if (!row) return false;
  await addEvent(row.client_id, "base_invite", "Нажал «Не писать мне»", "клиент");
  await stopList(row.client_id);
  return true;
}

// ---------- the person opens their link ----------

export type OpenResult =
  | { status: "unknown" }
  | {
      status: "opened";
      /** Telegram confirms this is the person from the card: greet by name. */
      recognized: boolean;
      firstName: string;
      city: string;
      clientId: string;
      channel: InviteChannel;
      firstOpen: boolean;
    };

export async function openInvite(
  token: string,
  from: { id: number; username?: string; first_name?: string },
): Promise<OpenResult> {
  if (!dbAvailable()) return { status: "unknown" };
  await ensureBaseReturnSchema();
  const s = sql();
  const [row] = await s<
    {
      client_id: string;
      channel: InviteChannel;
      was_opened: boolean;
      display_name: string;
      first_name: string | null;
      tg_user_id: string | null;
      tg_username: string | null;
      city: string;
    }[]
  >`
    WITH prev AS (SELECT id, opened_at FROM base_invites WHERE token = ${token} AND declined_at IS NULL)
    UPDATE base_invites i SET opened_at = COALESCE(i.opened_at, now()),
      opened_tg_user_id = COALESCE(i.opened_tg_user_id, ${from.id}),
      sent_at = COALESCE(i.sent_at, now())
    FROM prev, clients c
    WHERE i.id = prev.id AND c.id = i.client_id
    RETURNING i.client_id, i.channel, prev.opened_at IS NOT NULL AS was_opened, c.display_name,
      c.first_name, c.tg_user_id::text, c.tg_username, c.city`;
  if (!row) return { status: "unknown" };
  // A forwarded link must not show someone else's name: only the same
  // Telegram account, or the same @username (Telegram vouches for it).
  const recognized =
    (row.tg_user_id !== null && Number(row.tg_user_id) === from.id) ||
    (!!from.username &&
      !!row.tg_username &&
      row.tg_username.replace(/^@/, "").toLowerCase() === from.username.toLowerCase());
  if (!row.was_opened)
    await addEvent(
      row.client_id,
      "base_invite",
      recognized
        ? "Открыл личную ссылку"
        : `Личную ссылку открыл другой аккаунт Telegram (ID ${from.id}${from.username ? `, @${from.username}` : ""})`,
      "клиент",
    );
  return {
    status: "opened",
    recognized,
    firstName: recognized ? firstNameOf(row.first_name || row.display_name) : "",
    city: row.city,
    clientId: row.client_id,
    channel: row.channel,
    firstOpen: !row.was_opened,
  };
}

const OPEN_TEXT = {
  ru: {
    hello: (n: string) =>
      n
        ? `✦ С возвращением, ${escapeHtml(n)}. Мы вас узнали.`
        : "✦ Добро пожаловать в Trump Curves.",
    body:
      "Это ваш личный вход. Менеджер уже видит, что вы зашли, и ответит прямо здесь. " +
      "Просто напишите, на какой город и день ищете, или откройте каталог кнопкой ниже. " +
      "Всё строго конфиденциально.",
    open: "✦ Открыть каталог",
    unknown: "Эта ссылка больше не действует. Просто напишите сюда, и менеджер ответит.",
  },
  en: {
    hello: (n: string) =>
      n ? `✦ Welcome back, ${escapeHtml(n)}. We recognised you.` : "✦ Welcome to Trump Curves.",
    body:
      "This is your personal entrance. A manager already sees you are here and will answer in this chat. " +
      "Just write the city and day, or open the catalogue below. Everything stays confidential.",
    open: "✦ Open the catalogue",
    unknown: "This link no longer works. Just write here and a manager will answer.",
  },
} as const;

export function openReply(
  r: OpenResult,
  lang: string | null | undefined,
): { text: string; reply_markup?: InlineKeyboard } {
  const t = OPEN_TEXT[textLocale(lang)];
  if (r.status !== "opened") return { text: t.unknown };
  const base = webAppUrl();
  return {
    text: `${t.hello(r.firstName)}\n\n${t.body}`,
    reply_markup: base ? new InlineKeyboard().webApp(t.open, `${base}/profiles`) : undefined,
  };
}

/** Tell the managers the moment someone from the base comes back. */
export async function announceReturn(
  r: OpenResult,
  from: { id: number; username?: string; first_name?: string },
): Promise<void> {
  if (r.status !== "opened" || !r.firstOpen) return;
  const [c] = await sql()<{ display_name: string }[]>`
    SELECT display_name FROM clients WHERE id = ${r.clientId}`;
  const who = from.username ? `@${escapeHtml(from.username)}` : `ID ${from.id}`;
  const base = webAppUrl();
  await notifyAdmins(
    `🔑 <b>Клиент из базы открыл личный вход</b>\n` +
      `${escapeHtml(c?.display_name || "Без имени")} · ${who}` +
      `${r.recognized ? "" : "\n⚠️ Ссылку открыл другой аккаунт Telegram: возможно, переслали."}\n` +
      `${r.channel === "bot" ? "Ссылку прислал бот." : "Ссылку отправил менеджер."} ` +
      `Ответьте в течение нескольких минут, пока гость в чате.`,
    base
      ? new InlineKeyboard().webApp("Карточка клиента", `${base}/admin?client=${r.clientId}`)
      : undefined,
  ).catch((e) => console.error("[base-return] notify failed:", e));
}

// ---------- results ----------

export type ReturnReport = Record<
  InviteChannel,
  {
    sent: number;
    opened: number;
    requests: number;
    paid: number;
    declined: number;
    blocked: number;
  }
>;

/** From link to request and paid access, per path, for the last 90 days. */
export async function returnReport(): Promise<ReturnReport> {
  const empty = { sent: 0, opened: 0, requests: 0, paid: 0, declined: 0, blocked: 0 };
  const out: ReturnReport = { bot: { ...empty }, manual: { ...empty } };
  if (!dbAvailable()) return out;
  await ensureBaseReturnSchema();
  const s = sql();
  const [pay] = await s<{ a: string | null; b: string | null }[]>`
    SELECT to_regclass('club_payments')::text AS a, to_regclass('club_manual_orders')::text AS b`;
  const paid =
    pay?.a && pay?.b
      ? s`(EXISTS (SELECT 1 FROM club_payments p WHERE p.tg_user_id = i.opened_tg_user_id
            AND p.status = 'paid' AND p.created_at >= i.opened_at)
          OR EXISTS (SELECT 1 FROM club_manual_orders o WHERE o.tg_user_id = i.opened_tg_user_id
            AND o.status = 'paid' AND o.updated_at >= i.opened_at))`
      : s`false`;
  const rows = await s<
    {
      channel: InviteChannel;
      sent: number;
      opened: number;
      requests: number;
      paid: number;
      declined: number;
      blocked: number;
    }[]
  >`
    SELECT i.channel,
      COUNT(*) FILTER (WHERE i.sent_at IS NOT NULL)::int AS sent,
      COUNT(*) FILTER (WHERE i.opened_at IS NOT NULL)::int AS opened,
      COUNT(*) FILTER (WHERE i.opened_at IS NOT NULL AND EXISTS (
        SELECT 1 FROM leads l WHERE l.tg_user_id = i.opened_tg_user_id
          AND l.created_at >= i.opened_at))::int AS requests,
      COUNT(*) FILTER (WHERE i.opened_at IS NOT NULL AND ${paid})::int AS paid,
      COUNT(*) FILTER (WHERE i.declined_at IS NOT NULL)::int AS declined,
      COUNT(*) FILTER (WHERE i.failed = 'blocked')::int AS blocked
    FROM base_invites i
    WHERE i.created_at > now() - interval '90 days'
    GROUP BY i.channel`;
  for (const r of rows) {
    out[r.channel] = {
      sent: r.sent,
      opened: r.opened,
      requests: r.requests,
      paid: r.paid,
      declined: r.declined,
      blocked: r.blocked,
    };
  }
  return out;
}
