import type { Api } from "grammy";
import { InlineKeyboard } from "grammy";
import { dbAvailable, sql } from "./db";
import { addEvent } from "./crm";
import { escapeHtml } from "./html";
import { identitiesBlocked } from "./outreach-guard";
import { onStoplist } from "./client-stoplist";
import { PassError, ensurePassSchema, moneyOf, type Money } from "./pass";

// Bringing back people who left the chat and every resource.
//
// The hard fact first: a bot can write only to someone who once pressed
// Start in it. Someone who entered a chat and left it again, and never opened
// the bot, cannot be written to by the bot at all, and a mass message from a
// personal account gets that account banned. So it works in three layers:
//
//   Anchor   – nobody new is lost again. The welcome's city answer offers
//              «сообщать о новых анкетах в Москве» behind a Start link
//              (?start=pa_moscow): one tap, and the person subscribed to
//              something they want, which is a lasting, legitimate channel.
//   Soft exit – the moment someone with an anchor leaves the chat or a
//              resource, the bot asks once why (too many messages, not for me)
//              and keeps a personal seat: a one-time link for them alone,
//              valid 14 days. The reasons tell the owner what drives people
//              away; the seat brings back the ones who left on impulse.
//   Back door – for those already gone: the bot checks every person on the
//              lists against the chat and the resources (Telegram tells an
//              admin bot who is a member), finds who is in none of them, and:
//                · can write to them: one personal message with their own
//                  one-time seat, a daily cap, «Не писать мне»;
//                · cannot, but has an @username: a manager's personal queue
//                  with the text ready and the seat link inside, 25 a day;
//                · neither: counted honestly, never contacted.
// A seat link is for one person and one entry, so a return is counted
// exactly, and a forwarded link cannot let a stranger in twice.

/** A seat is kept this long after someone leaves. */
export const SEAT_DAYS = 14;
/** At most one soft-exit note per person in this many days. */
export const EXIT_GAP_DAYS = 30;
/** A person gone for good is offered a way back no more often than this. */
export const RETURN_GAP_DAYS = 60;
/** Daily caps: the bot's return notes and one manager's personal messages. */
export const RETURN_BOT_DAILY = 200;
export const RETURN_MANUAL_DAILY = 25;
/** Membership checks: comfortably under Telegram's 30 requests a second. */
const CHECK_PAUSE_MS = 70;

export const EXIT_REASONS = {
  noise: "Слишком много сообщений",
  irrelevant: "Неактуально",
  privacy: "Беспокоюсь о приватности",
  other: "Другое",
} as const;
export type ExitReason = keyof typeof EXIT_REASONS;

let _ready: Promise<void> | null = null;

export function ensureReturnSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensurePassSchema();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS pass_anchor (
        tg_user_id BIGINT PRIMARY KEY,
        city_slug TEXT NOT NULL DEFAULT '',
        at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
    await s`
      CREATE TABLE IF NOT EXISTS pass_seats (
        id BIGSERIAL PRIMARY KEY,
        tg_user_id BIGINT NOT NULL,
        chat_id BIGINT NOT NULL,
        title TEXT NOT NULL,
        invite_link TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        channel TEXT,
        sent_by TEXT,
        reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        expires_at TIMESTAMPTZ NOT NULL,
        sent_at TIMESTAMPTZ,
        skipped_at TIMESTAMPTZ,
        returned_at TIMESTAMPTZ
      )`;
    await s`CREATE INDEX IF NOT EXISTS idx_pass_seats_user ON pass_seats(tg_user_id, created_at DESC)`;
    await s`
      CREATE TABLE IF NOT EXISTS pass_gone (
        tg_user_id BIGINT PRIMARY KEY,
        username TEXT,
        first_name TEXT,
        reachable BOOLEAN NOT NULL,
        checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
    await s`
      CREATE TABLE IF NOT EXISTS pass_scan (
        id BIGSERIAL PRIMARY KEY,
        started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        finished_at TIMESTAMPTZ,
        total INT NOT NULL DEFAULT 0,
        checked INT NOT NULL DEFAULT 0,
        gone INT NOT NULL DEFAULT 0,
        failed TEXT
      )`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

// ---------- who the bot may write to ----------

/**
 * The bot may write: they pressed Start (and did not block it since) or
 * anchored themselves, and nothing says no: «Не писать мне», the stop lists.
 */
export async function canWrite(userId: number): Promise<boolean> {
  const s = sql();
  const [r] = await s<{ ok: boolean; invites: string | null }[]>`
    SELECT (
      (EXISTS (SELECT 1 FROM clients WHERE tg_user_id = ${userId} AND bot_started_at IS NOT NULL)
        OR EXISTS (SELECT 1 FROM pass_anchor WHERE tg_user_id = ${userId}))
      AND NOT EXISTS (SELECT 1 FROM clients WHERE tg_user_id = ${userId}
          AND bot_blocked_at IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM pass_quiet WHERE tg_user_id = ${userId})
    ) AS ok, to_regclass('base_invites')::text AS invites`;
  if (!r?.ok) return false;
  // «Не писать мне» said under a «Возврат из базы» note counts here too.
  if (r.invites) {
    const [no] = await s`SELECT 1 FROM base_invites i JOIN clients c ON c.id = i.client_id
      WHERE c.tg_user_id = ${userId} AND i.declined_at IS NOT NULL LIMIT 1`;
    if (no) return false;
  }
  if (await onStoplist(userId).catch(() => true)) return false;
  return !(await identitiesBlocked({ tgUserId: userId }).catch(() => true));
}

// ---------- anchor ----------

export const ANCHOR_RE = /^pa_([a-z0-9-]{2,40})$/;

export function anchorLink(botUsername: string | undefined, slug: string): string | null {
  const bot = (botUsername ?? "").replace(/^@/, "");
  return bot ? `https://t.me/${bot}?start=pa_${slug}` : null;
}

/**
 * Someone pressed Start from the welcome: new profiles of their city from
 * now on, through the regular alerts (/news turns them off).
 */
export async function anchor(
  userId: number,
  slug: string,
): Promise<{ ok: boolean; city: string; ruIn: string }> {
  await ensureReturnSchema();
  const { CITIES } = await import("@/lib/cities");
  const city = CITIES.find((c) => c.slug === slug);
  const s = sql();
  await s`
    INSERT INTO pass_anchor (tg_user_id, city_slug) VALUES (${userId}, ${city ? slug : ""})
    ON CONFLICT (tg_user_id) DO UPDATE SET city_slug = EXCLUDED.city_slug, at = now()`;
  // The person asked for it themselves: «Не писать мне» from before is lifted.
  await s`DELETE FROM pass_quiet WHERE tg_user_id = ${userId}`;
  const { subscribeAlerts } = await import("./profile-alerts");
  await subscribeAlerts(userId);
  if (city) await s`UPDATE profile_alerts SET city = ${slug} WHERE tg_user_id = ${userId}`;
  return { ok: true, city: city?.ru ?? "", ruIn: city?.ruIn ?? "" };
}

// ---------- seats: one person, one entry ----------

async function makeSeat(
  api: Api,
  o: {
    userId: number;
    chatId: number;
    title: string;
    kind: "exit" | "return";
    days: number;
    channel?: "bot" | "manual";
    sentBy?: string;
  },
): Promise<{ id: string; link: string; expiresAt: Date }> {
  const expiresAt = new Date(Date.now() + o.days * 86_400_000);
  const link = await api.createChatInviteLink(o.chatId, {
    name: `Место ${o.userId}`.slice(0, 32),
    member_limit: 1,
    expire_date: Math.floor(expiresAt.getTime() / 1000),
  });
  const [row] = await sql()<{ id: string }[]>`
    INSERT INTO pass_seats (tg_user_id, chat_id, title, invite_link, kind, channel, sent_by, expires_at)
    VALUES (${o.userId}, ${o.chatId}, ${o.title}, ${link.invite_link}, ${o.kind},
      ${o.channel ?? "bot"}, ${o.sentBy ?? null}, ${expiresAt})
    RETURNING id::text`;
  return { id: row.id, link: link.invite_link, expiresAt };
}

const fmtDate = (d: Date) =>
  d.toLocaleDateString("ru-RU", { day: "numeric", month: "long", timeZone: "Europe/Moscow" });

/** The chats we bring people back to: the home chat(s) and active resources. */
async function placesOf(): Promise<{ chatId: number; title: string; home: boolean }[]> {
  const s = sql();
  const home = await s<{ chat_id: string }[]>`SELECT chat_id::text FROM pass_showcase`;
  const res = await s<{ chat_id: string; title: string }[]>`
    SELECT chat_id::text, title FROM pass_resources WHERE active`;
  return [
    ...home.map((h) => ({ chatId: Number(h.chat_id), title: "", home: true })),
    ...res.map((r) => ({ chatId: Number(r.chat_id), title: r.title, home: false })),
  ];
}

async function chatTitle(api: Api, chatId: number, fallback: string): Promise<string> {
  if (fallback) return fallback;
  const c = await api.getChat(chatId).catch(() => null);
  return (c && "title" in c && c.title) || "наш чат";
}

// ---------- soft exit ----------

export function exitMessage(
  title: string,
  seatLink: string,
  seatId: string,
  until: Date,
  firstName: string,
): { text: string; reply_markup: InlineKeyboard } {
  const name = firstName.trim().split(/\s+/)[0] ?? "";
  const kb = new InlineKeyboard()
    .url("✦ Вернуться, место сохранено", seatLink)
    .row()
    .text(EXIT_REASONS.noise, `pass_why:${seatId}:noise`)
    .row()
    .text(EXIT_REASONS.irrelevant, `pass_why:${seatId}:irrelevant`)
    .row()
    .text(EXIT_REASONS.privacy, `pass_why:${seatId}:privacy`)
    .row()
    .text("Не писать мне", "pass_quiet");
  return {
    text:
      `${name ? `${escapeHtml(name)}, вы` : "Вы"} вышли из «${escapeHtml(title)}». ` +
      `Ваше место сохранено до ${fmtDate(until)}: ссылка ниже только для вас и сработает один раз.\n\n` +
      "Если ушли из-за чего-то конкретного, скажите одним нажатием. Мы читаем каждый ответ и это правда меняет чат.",
    reply_markup: kb,
  };
}

/**
 * Someone left the home chat or a resource. With a channel to them and no
 * note in the last EXIT_GAP_DAYS: one note with a personal seat.
 */
export async function noteExit(
  api: Api,
  chat: { id: number; title?: string },
  user: { id: number; first_name?: string; is_bot?: boolean },
): Promise<"sent" | "skipped"> {
  if (!dbAvailable() || user.is_bot) return "skipped";
  await ensureReturnSchema();
  const places = await placesOf();
  const place = places.find((p) => p.chatId === chat.id);
  if (!place) return "skipped";
  const [recent] = await sql()`SELECT 1 FROM pass_seats WHERE tg_user_id = ${user.id}
    AND kind = 'exit' AND created_at > now() - make_interval(days => ${EXIT_GAP_DAYS})`;
  if (recent || !(await canWrite(user.id))) return "skipped";
  const title = place.title || chat.title || (await chatTitle(api, chat.id, ""));
  try {
    const seat = await makeSeat(api, {
      userId: user.id,
      chatId: chat.id,
      title,
      kind: "exit",
      days: SEAT_DAYS,
    });
    const msg = exitMessage(title, seat.link, seat.id, seat.expiresAt, user.first_name ?? "");
    await api.sendMessage(user.id, msg.text, {
      parse_mode: "HTML",
      reply_markup: msg.reply_markup,
    });
    await sql()`UPDATE pass_seats SET sent_at = now() WHERE id = ${seat.id}::bigint`;
    return "sent";
  } catch (e) {
    console.warn("[pass-return] exit note failed:", (e as Error)?.message);
    return "skipped";
  }
}

const REASON_REPLY: Record<ExitReason, string> = {
  noise:
    "Спасибо, это важно. Если вернётесь, просто включите в чате «Без звука»: всё самое важное мы закрепляем, его видно и без уведомлений.",
  irrelevant: "Спасибо, учтём. Место за вами сохранено, если передумаете.",
  privacy:
    "Спасибо, что сказали. Участников чата видят только администраторы, а куда вы вступаете, не видит никто. Место за вами сохранено.",
  other: "Спасибо, учтём. Место за вами сохранено.",
};

export async function exitReason(
  seatId: string,
  userId: number,
  reason: ExitReason,
): Promise<string | null> {
  await ensureReturnSchema();
  const rows = await sql()`UPDATE pass_seats SET reason = ${reason}
    WHERE id = ${seatId}::bigint AND tg_user_id = ${userId} RETURNING id`;
  if (!rows.length) return null;
  const [c] = await sql()<{ id: string }[]>`SELECT id FROM clients WHERE tg_user_id = ${userId}`;
  if (c)
    await addEvent(c.id, "pass", `Вышел из чата, причина: ${EXIT_REASONS[reason]}`, "клиент").catch(
      () => {},
    );
  return REASON_REPLY[reason];
}

/** Someone joined a place: a seat link they came by, or anyone gone coming back. */
export async function noteJoin(
  chatId: number,
  userId: number,
  inviteLink?: string | null,
): Promise<boolean> {
  if (!dbAvailable()) return false;
  await ensureReturnSchema();
  const s = sql();
  // Telegram shows a link to others with its tail hidden; the bot sees its own links whole.
  const rows = inviteLink
    ? await s`UPDATE pass_seats SET returned_at = COALESCE(returned_at, now())
        WHERE invite_link = ${inviteLink} AND tg_user_id = ${userId} RETURNING id`
    : [];
  // Any other way back counts for the latest open seat of theirs in this chat.
  const other = rows.length
    ? rows
    : await s`UPDATE pass_seats SET returned_at = now()
        WHERE id = (SELECT id FROM pass_seats WHERE tg_user_id = ${userId} AND chat_id = ${chatId}
          AND returned_at IS NULL AND sent_at IS NOT NULL ORDER BY id DESC LIMIT 1)
        RETURNING id`;
  if (other.length) await s`DELETE FROM pass_gone WHERE tg_user_id = ${userId}`.catch(() => {});
  return other.length > 0;
}

// ---------- back door: find who is gone ----------

const IN = new Set(["member", "administrator", "creator"]);

/** In this chat now, by Telegram's own word. Unknown counts as in: never guess "gone". */
async function isMember(api: Api, chatId: number, userId: number): Promise<boolean> {
  try {
    const m = await api.getChatMember(chatId, userId);
    return IN.has(m.status) || (m.status === "restricted" && m.is_member);
  } catch (e) {
    const retry = (e as { parameters?: { retry_after?: number } })?.parameters?.retry_after;
    if (retry) {
      await new Promise((r) => setTimeout(r, retry * 1000));
      return isMember(api, chatId, userId);
    }
    // "user not found" (never in this chat) is a no; anything else: assume in.
    return !/user not found|PARTICIPANT_ID_INVALID|member not found/i.test(
      String((e as Error)?.message),
    );
  }
}

export type ScanState = {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  total: number;
  checked: number;
  gone: number;
};

let scanning: Promise<void> | null = null;

/**
 * Check everyone known by Telegram ID (on a list, or let into a resource)
 * against the home chat and every active resource. Gone = in none of them.
 * Runs in the background at Telegram's pace; the panel shows the progress.
 */
export async function startScan(api: Api, opts: { pauseMs?: number } = {}): Promise<boolean> {
  await ensureReturnSchema();
  if (scanning) return false;
  const places = await placesOf();
  if (!places.length)
    throw new PassError("Сначала опубликуйте витрину в чате или подключите ресурс");
  const s = sql();
  const people = await s<{ tg_user_id: string; username: string | null }[]>`
    SELECT tg_user_id::text, max(username) AS username FROM (
      SELECT tg_user_id, username FROM pass_members WHERE tg_user_id IS NOT NULL
      UNION ALL SELECT tg_user_id, NULL FROM pass_events WHERE kind IN ('approved', 'approved_manual')
    ) p GROUP BY tg_user_id`;
  const [scan] = await s<{ id: string }[]>`
    INSERT INTO pass_scan (total) VALUES (${people.length}) RETURNING id::text`;
  scanning = (async () => {
    let checked = 0;
    let gone = 0;
    try {
      for (const p of people) {
        const userId = Number(p.tg_user_id);
        let inside = false;
        for (const pl of places) {
          if (await isMember(api, pl.chatId, userId)) {
            inside = true;
            break;
          }
          if (opts.pauseMs !== 0)
            await new Promise((r) => setTimeout(r, opts.pauseMs ?? CHECK_PAUSE_MS));
        }
        if (inside) {
          await s`DELETE FROM pass_gone WHERE tg_user_id = ${userId}`;
        } else {
          gone++;
          const [c] = await s<{ tg_username: string | null; first_name: string | null }[]>`
            SELECT tg_username, first_name FROM clients WHERE tg_user_id = ${userId} LIMIT 1`;
          await s`
            INSERT INTO pass_gone (tg_user_id, username, first_name, reachable)
            VALUES (${userId}, ${p.username ?? c?.tg_username ?? null}, ${c?.first_name ?? null},
              ${await canWrite(userId)})
            ON CONFLICT (tg_user_id) DO UPDATE SET username = EXCLUDED.username,
              first_name = EXCLUDED.first_name, reachable = EXCLUDED.reachable, checked_at = now()`;
        }
        checked++;
        if (checked % 25 === 0)
          await s`UPDATE pass_scan SET checked = ${checked}, gone = ${gone} WHERE id = ${scan.id}::bigint`;
      }
      await s`UPDATE pass_scan SET checked = ${checked}, gone = ${gone}, finished_at = now()
        WHERE id = ${scan.id}::bigint`;
    } catch (e) {
      await s`UPDATE pass_scan SET failed = ${String((e as Error)?.message).slice(0, 300)},
        finished_at = now() WHERE id = ${scan.id}::bigint`.catch(() => {});
      throw e;
    }
  })()
    .catch((e) => console.error("[pass-return] scan failed:", e))
    .finally(() => {
      scanning = null;
    });
  return true;
}

/** For tests and the panel: wait for a scan in progress. */
export const scanDone = () => scanning ?? Promise.resolve();

// ---------- back door: bring them back ----------

/** The home chat a person is brought back to (the first showcase chat). */
async function homeOf(api: Api): Promise<{ chatId: number; title: string } | null> {
  const places = await placesOf();
  const p = places.find((x) => x.home) ?? places[0];
  if (!p) return null;
  return { chatId: p.chatId, title: await chatTitle(api, p.chatId, p.title) };
}

export function returnMessage(
  title: string,
  link: string,
  until: Date,
  firstName: string,
): { text: string; reply_markup: InlineKeyboard } {
  const name = firstName.trim().split(/\s+/)[0] ?? "";
  return {
    text:
      `${name ? `Здравствуйте, ${escapeHtml(name)}.` : "Здравствуйте."} ` +
      `Вы были в нашем чате «${escapeHtml(title)}», и место за вами мы сохранили. ` +
      `Ссылка ниже только для вас: один вход, без заявок и ожидания, до ${fmtDate(until)}.\n\n` +
      "Если неактуально, нажмите «Не писать мне», и мы больше не напишем.",
    reply_markup: new InlineKeyboard()
      .url("✦ Вернуться в чат", link)
      .row()
      .text("Не писать мне", "pass_quiet"),
  };
}

/** A manager's personal message to someone the bot cannot write to. */
export function manualReturnText(o: {
  firstName: string;
  manager: string;
  title: string;
  link: string;
}): string {
  const name = o.firstName.trim().split(/\s+/)[0] ?? "";
  const me = o.manager.trim() ? `Это ${o.manager.trim()} из Trump Curves.` : "Это Trump Curves.";
  return (
    `${name ? `Здравствуйте, ${name}!` : "Здравствуйте!"} ${me} ` +
    `Вы были у нас в чате «${o.title}», место за вами сохранено. ` +
    `Личная ссылка, сработает один раз:\n${o.link}\n\n` +
    "Если неактуально, просто ответьте «нет», и я больше не напишу."
  );
}

const offeredRecently = (s: ReturnType<typeof sql>) =>
  s`EXISTS (SELECT 1 FROM pass_seats x WHERE x.tg_user_id = g.tg_user_id AND x.kind = 'return'
    AND x.created_at > now() - make_interval(days => ${RETURN_GAP_DAYS}))`;

export type ReturnSendResult = { sent: number; failed: number; left: number };

/** The bot brings back the gone it may write to, up to today's cap. Owner's button. */
export async function sendReturns(
  api: Api,
  actor: string,
  opts: { pauseMs?: number } = {},
): Promise<ReturnSendResult> {
  await ensureReturnSchema();
  const home = await homeOf(api);
  if (!home) throw new PassError("Сначала опубликуйте витрину в чате");
  const s = sql();
  const [today] = await s<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM pass_seats WHERE kind = 'return' AND channel = 'bot'
      AND created_at > date_trunc('day', now())`;
  const room = Math.max(0, RETURN_BOT_DAILY - (today?.n ?? 0));
  const list = await s<{ tg_user_id: string; first_name: string | null }[]>`
    SELECT g.tg_user_id::text, g.first_name FROM pass_gone g
    WHERE g.reachable AND NOT ${offeredRecently(s)}
    ORDER BY g.checked_at LIMIT ${room}`;
  let sent = 0;
  let failed = 0;
  for (const g of list) {
    const userId = Number(g.tg_user_id);
    if (!(await canWrite(userId))) {
      await s`UPDATE pass_gone SET reachable = false WHERE tg_user_id = ${userId}`;
      continue;
    }
    try {
      const seat = await makeSeat(api, {
        userId,
        chatId: home.chatId,
        title: home.title,
        kind: "return",
        days: 7,
        channel: "bot",
        sentBy: actor,
      });
      const msg = returnMessage(home.title, seat.link, seat.expiresAt, g.first_name ?? "");
      await api.sendMessage(userId, msg.text, {
        parse_mode: "HTML",
        reply_markup: msg.reply_markup,
      });
      await s`UPDATE pass_seats SET sent_at = now() WHERE id = ${seat.id}::bigint`;
      sent++;
    } catch (e) {
      failed++;
      if (/blocked|deactivated|chat not found|403/i.test(String((e as Error)?.message))) {
        await s`UPDATE pass_gone SET reachable = false WHERE tg_user_id = ${userId}`;
        await s`UPDATE clients SET bot_blocked_at = now() WHERE tg_user_id = ${userId}`;
      }
    }
    if (opts.pauseMs !== 0) await new Promise((r) => setTimeout(r, opts.pauseMs ?? 120));
  }
  const [left] = await s<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM pass_gone g WHERE g.reachable AND NOT ${offeredRecently(s)}`;
  return { sent, failed, left: left?.n ?? 0 };
}

export type ManualItem = {
  seatId: string;
  username: string;
  text: string;
  chatUrl: string;
};

/**
 * Today's personal messages for one manager: gone people the bot cannot
 * write to but who have an @username, each with their own seat link.
 */
export async function manualReturns(
  api: Api | null,
  manager: { key: string; firstName: string },
): Promise<{ items: ManualItem[]; doneToday: number; cap: number }> {
  await ensureReturnSchema();
  const s = sql();
  const pending = () =>
    s<
      {
        id: string;
        invite_link: string;
        title: string;
        username: string;
        first_name: string | null;
      }[]
    >`
      SELECT x.id::text, x.invite_link, x.title, g.username, g.first_name
      FROM pass_seats x JOIN pass_gone g ON g.tg_user_id = x.tg_user_id
      WHERE x.kind = 'return' AND x.channel = 'manual' AND x.sent_by = ${manager.key}
        AND x.sent_at IS NULL AND x.skipped_at IS NULL AND x.expires_at > now()
        AND g.username IS NOT NULL
      ORDER BY x.id`;
  let rows = await pending();
  const [done] = await s<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM pass_seats WHERE kind = 'return' AND channel = 'manual'
      AND sent_by = ${manager.key} AND created_at > date_trunc('day', now())`;
  const room = RETURN_MANUAL_DAILY - (done?.n ?? 0);
  if (rows.length === 0 && room > 0 && api) {
    const home = await homeOf(api);
    if (home) {
      const next = await s<{ tg_user_id: string }[]>`
        SELECT g.tg_user_id::text FROM pass_gone g
        WHERE NOT g.reachable AND g.username IS NOT NULL AND NOT ${offeredRecently(s)}
          AND NOT EXISTS (SELECT 1 FROM pass_quiet q WHERE q.tg_user_id = g.tg_user_id)
        ORDER BY g.checked_at LIMIT ${room}`;
      for (const g of next) {
        const userId = Number(g.tg_user_id);
        if (await onStoplist(userId).catch(() => true)) continue;
        if (await identitiesBlocked({ tgUserId: userId }).catch(() => true)) continue;
        await makeSeat(api, {
          userId,
          chatId: home.chatId,
          title: home.title,
          kind: "return",
          days: 7,
          channel: "manual",
          sentBy: manager.key,
        }).catch((e) => console.warn("[pass-return] seat failed:", (e as Error)?.message));
      }
      rows = await pending();
    }
  }
  const { chatUrlFor } = await import("./base-return");
  return {
    items: rows.map((r) => {
      const text = manualReturnText({
        firstName: r.first_name ?? "",
        manager: manager.firstName,
        title: r.title,
        link: r.invite_link,
      });
      return {
        seatId: r.id,
        username: r.username,
        text,
        chatUrl: chatUrlFor(r.username, null, text) ?? `https://t.me/${r.username}`,
      };
    }),
    doneToday: done?.n ?? 0,
    cap: RETURN_MANUAL_DAILY,
  };
}

/** A manager marks a personal message: sent, skipped, or «нет» (never again). */
export async function markManual(
  seatId: string,
  mark: "sent" | "skip" | "declined",
): Promise<boolean> {
  await ensureReturnSchema();
  const s = sql();
  const [row] = await s<{ tg_user_id: string }[]>`
    UPDATE pass_seats SET
      sent_at = CASE WHEN ${mark} = 'sent' THEN COALESCE(sent_at, now()) ELSE sent_at END,
      skipped_at = CASE WHEN ${mark} <> 'sent' THEN now() ELSE skipped_at END
    WHERE id = ${seatId}::bigint AND kind = 'return' AND channel = 'manual'
    RETURNING tg_user_id::text`;
  if (!row) return false;
  if (mark === "declined") {
    const { setQuiet } = await import("./pass");
    await setQuiet(Number(row.tg_user_id));
  }
  return true;
}

// ---------- results ----------

export type ReturnReport = {
  scan: ScanState;
  gone: { total: number; reachable: number; byUsername: number; unreachable: number };
  /** Gone people the bot may write to and nobody offered a seat lately. */
  readyBot: number;
  exits: { notes: number; returned: number; reasons: { reason: string; n: number }[] };
  returns: {
    bot: { sent: number; returned: number };
    manual: { sent: number; returned: number };
  };
  anchors: number;
  /** Everyone who came back through a seat: requests and paid access after it. */
  money: Money;
};

export async function returnReport(): Promise<ReturnReport> {
  const scanEmpty: ScanState = {
    running: false,
    startedAt: null,
    finishedAt: null,
    total: 0,
    checked: 0,
    gone: 0,
  };
  const empty: ReturnReport = {
    scan: scanEmpty,
    gone: { total: 0, reachable: 0, byUsername: 0, unreachable: 0 },
    readyBot: 0,
    exits: { notes: 0, returned: 0, reasons: [] },
    returns: { bot: { sent: 0, returned: 0 }, manual: { sent: 0, returned: 0 } },
    anchors: 0,
    money: { people: 0, requests: 0, paid: 0 },
  };
  if (!dbAvailable()) return empty;
  await ensureReturnSchema();
  const s = sql();
  const [scan] = await s<
    {
      started_at: Date;
      finished_at: Date | null;
      total: number;
      checked: number;
      gone: number;
    }[]
  >`SELECT started_at, finished_at, total, checked, gone FROM pass_scan ORDER BY id DESC LIMIT 1`;
  const [g] = await s<{ total: number; reachable: number; by_username: number }[]>`
    SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE reachable)::int AS reachable,
      COUNT(*) FILTER (WHERE NOT reachable AND username IS NOT NULL)::int AS by_username
    FROM pass_gone`;
  const [ready] = await s<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM pass_gone g WHERE g.reachable AND NOT ${offeredRecently(s)}`;
  const seats = await s<{ kind: string; channel: string; sent: number; returned: number }[]>`
    SELECT kind, COALESCE(channel, 'bot') AS channel,
      COUNT(*) FILTER (WHERE sent_at IS NOT NULL)::int AS sent,
      COUNT(*) FILTER (WHERE returned_at IS NOT NULL)::int AS returned
    FROM pass_seats WHERE created_at > now() - interval '90 days' GROUP BY kind, channel`;
  const reasons = await s<{ reason: string; n: number }[]>`
    SELECT reason, COUNT(*)::int AS n FROM pass_seats
    WHERE kind = 'exit' AND reason IS NOT NULL AND created_at > now() - interval '90 days'
    GROUP BY reason ORDER BY n DESC`;
  const [a] = await s<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM pass_anchor`;
  const back = await s<{ tg_user_id: string; since: Date }[]>`
    SELECT tg_user_id::text, min(returned_at) AS since FROM pass_seats
    WHERE returned_at IS NOT NULL GROUP BY tg_user_id`;
  const money = await moneyOf(back);
  const pick = (kind: string, channel: string) =>
    seats.find((x) => x.kind === kind && x.channel === channel) ?? { sent: 0, returned: 0 };
  const exitBot = pick("exit", "bot");
  return {
    scan: scan
      ? {
          running: !!scanning || !scan.finished_at,
          startedAt: new Date(scan.started_at).toISOString(),
          finishedAt: scan.finished_at ? new Date(scan.finished_at).toISOString() : null,
          total: scan.total,
          checked: scan.checked,
          gone: scan.gone,
        }
      : scanEmpty,
    gone: {
      total: g?.total ?? 0,
      reachable: g?.reachable ?? 0,
      byUsername: g?.by_username ?? 0,
      unreachable: (g?.total ?? 0) - (g?.reachable ?? 0) - (g?.by_username ?? 0),
    },
    readyBot: ready?.n ?? 0,
    exits: {
      notes: exitBot.sent,
      returned: exitBot.returned,
      reasons: reasons.map((r) => ({
        reason: EXIT_REASONS[r.reason as ExitReason] ?? r.reason,
        n: r.n,
      })),
    },
    returns: {
      bot: { sent: pick("return", "bot").sent, returned: pick("return", "bot").returned },
      manual: { sent: pick("return", "manual").sent, returned: pick("return", "manual").returned },
    },
    anchors: a?.n ?? 0,
    money,
  };
}
