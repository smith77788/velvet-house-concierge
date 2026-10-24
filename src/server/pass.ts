import type { Api } from "grammy";
import { InlineKeyboard } from "grammy";
import { dbAvailable, sql } from "./db";
import { addEvent, ensureCrmSchema } from "./crm";
import { escapeHtml } from "./html";
import { notifyAdmins } from "./inquiry";
import { identitiesBlocked } from "./outreach-guard";
import { onStoplist } from "./client-stoplist";

// «Пропуск по списку»: people of our chat who already agreed to invitations
// get into the agency's other channels and groups by themselves, without a
// single mailing.
//
// A mailing is the wrong tool here: Telegram does not let a bot write first
// to someone who never opened it, and a mass message reads as spam. So it
// goes the other way round:
//   1. The owner sends the list of chat members (Telegram IDs, @usernames)
//      once, in the admin panel or as a file to the bot.
//   2. Every resource (a channel or group where the bot is an admin) gets its
//      own join-request link, and one pinned post in the chat (the showcase)
//      carries all of them.
//   3. Whoever is on the list is let in at once, the moment they tap: no
//      waiting, no manager. Their welcome note offers the resources they are
//      not in yet, so one entrance leads to the next.
//   4. Anyone else waits for a manager's «Впустить» / «Отклонить».
// The owner sees who came, who stayed and who left, per resource.
// «Не писать мне» under the welcome ends any note from the bot for good.

/** A list's member rows (the personal data) are deleted after this. */
export const LIST_KEEP_DAYS = 180;
/** Entry history (Telegram IDs) is kept this long for the results. */
export const EVENTS_KEEP_DAYS = 365;
/** A welcome offers at most this many other resources. */
const OFFER_MAX = 3;
export const LINK_NAME = "Пропуск Trump Curves";

export const DEFAULT_BASIS =
  "Согласие на коммуникацию, приглашения в проекты и рекламные рассылки дано при вступлении в чат";

let _ready: Promise<void> | null = null;

export function ensurePassSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureCrmSchema();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS pass_lists (
        id BIGSERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        basis TEXT NOT NULL,
        added_by TEXT NOT NULL,
        total INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
    await s`
      CREATE TABLE IF NOT EXISTS pass_members (
        id BIGSERIAL PRIMARY KEY,
        list_id BIGINT NOT NULL REFERENCES pass_lists(id) ON DELETE CASCADE,
        tg_user_id BIGINT,
        username TEXT
      )`;
    await s`CREATE INDEX IF NOT EXISTS idx_pass_members_id ON pass_members(tg_user_id)`;
    await s`CREATE INDEX IF NOT EXISTS idx_pass_members_username ON pass_members(username)`;
    await s`
      CREATE TABLE IF NOT EXISTS pass_resources (
        id BIGSERIAL PRIMARY KEY,
        chat_id BIGINT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        invite_link TEXT NOT NULL,
        active BOOLEAN NOT NULL DEFAULT true,
        added_by TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
    await s`
      CREATE TABLE IF NOT EXISTS pass_events (
        id BIGSERIAL PRIMARY KEY,
        resource_id BIGINT NOT NULL REFERENCES pass_resources(id) ON DELETE CASCADE,
        tg_user_id BIGINT NOT NULL,
        kind TEXT NOT NULL,
        list_id BIGINT,
        actor TEXT,
        at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
    await s`CREATE INDEX IF NOT EXISTS idx_pass_events_res ON pass_events(resource_id, tg_user_id, at)`;
    await s`
      CREATE TABLE IF NOT EXISTS pass_quiet (
        tg_user_id BIGINT PRIMARY KEY,
        at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
    await s`
      CREATE TABLE IF NOT EXISTS pass_showcase (
        chat_id BIGINT PRIMARY KEY,
        message_id BIGINT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

// ---------- reading a list ----------

export type ParsedList = {
  ids: number[];
  usernames: string[];
  phones: string[];
  emails: string[];
  /** Pieces that are none of the above. */
  unknown: number;
};

const USERNAME = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;
/** Header words a bare one-word line must not be taken for. */
const HEADER_WORDS = new Set([
  "username",
  "usernames",
  "user",
  "users",
  "telegram",
  "contact",
  "contacts",
  "members",
  "participants",
  "phone",
  "email",
]);

/**
 * Whatever the owner has: a column copied from a table, a CSV, a text file,
 * or Telegram Desktop's chat export (result.json). A Telegram ID is 5–10
 * digits; 11–15 digits or a leading + is a phone. A username needs @ or a
 * t.me link, unless it is alone on its line: a word in a table could be
 * anything.
 */
export function parseList(text: string): ParsedList {
  const ids = new Set<number>();
  const usernames = new Set<string>();
  const phones = new Set<string>();
  const emails = new Set<string>();
  let unknown = 0;
  const trimmed = text.trim();
  if (/^[[{]/.test(trimmed)) {
    // Telegram export: people are "user123456" in from_id / actor_id, and in
    // a members export as plain "id". Message ids and dates are ignored.
    for (const m of trimmed.matchAll(/"(?:from_id|actor_id|user_id)"\s*:\s*"user(\d{5,12})"/g))
      ids.add(Number(m[1]));
    for (const m of trimmed.matchAll(/"username"\s*:\s*"@?([A-Za-z][A-Za-z0-9_]{4,31})"/g))
      usernames.add(m[1].toLowerCase());
    return { ids: [...ids], usernames: [...usernames], phones: [], emails: [], unknown: 0 };
  }
  for (const raw of trimmed.split(/\r?\n/)) {
    // "+7 (999) 123-45-67" is one phone, not four pieces.
    const line = raw.replace(/\+\d[\d\s\-()]{8,20}\d/g, (ph) => {
      const digits = ph.replace(/\D/g, "");
      if (digits.length < 11 || digits.length > 15) return ph;
      phones.add(digits);
      return " ";
    });
    const tokens = line
      .split(/[\s,;|\t]+/)
      .map((t) => t.replace(/^["'«(]+|["'»).]+$/g, ""))
      .filter(Boolean);
    for (const piece of tokens) {
      const t = piece.trim();
      let m: RegExpMatchArray | null;
      if (
        (m = t.match(/^(?:https?:\/\/)?t(?:elegram)?\.me\/@?([A-Za-z][A-Za-z0-9_]{4,31})\/?$/i))
      ) {
        usernames.add(m[1].toLowerCase());
      } else if ((m = t.match(/^tg:\/\/user\?id=(\d{5,12})$/i))) {
        ids.add(Number(m[1]));
      } else if ((m = t.match(/^@([A-Za-z][A-Za-z0-9_]{4,31})$/))) {
        usernames.add(m[1].toLowerCase());
      } else if (/^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(t)) {
        emails.add(t.toLowerCase());
      } else if (/^\+\d[\d\-()]{9,18}$/.test(t)) {
        phones.add(t.replace(/\D/g, ""));
      } else if (/^\d{5,10}$/.test(t)) {
        ids.add(Number(t));
      } else if (/^\d{11,15}$/.test(t)) {
        phones.add(t);
      } else if (tokens.length === 1 && USERNAME.test(t) && !HEADER_WORDS.has(t.toLowerCase())) {
        usernames.add(t.toLowerCase());
      } else {
        unknown++;
      }
    }
  }
  return {
    ids: [...ids],
    usernames: [...usernames],
    phones: [...phones],
    emails: [...emails],
    unknown,
  };
}

export type AddListResult = {
  listId: string;
  added: number;
  byPhoneOrEmail: number;
  /** Phones and e-mails we could not tie to a Telegram account. */
  unmatched: number;
  unknown: number;
};

/**
 * Store a list. The owner confirms everyone on it agreed (the basis is kept
 * with the list as the record of it). Phones and e-mails count only when the
 * client base already ties them to a Telegram account: entry is by Telegram.
 */
export async function addList(input: {
  title: string;
  basis: string;
  text: string;
  actor: string;
}): Promise<AddListResult> {
  await ensurePassSchema();
  const basis = input.basis.trim().slice(0, 500);
  if (basis.length < 10) throw new Error("Укажите, где и как люди из списка дали согласие");
  const p = parseList(input.text.slice(0, 2_000_000));
  const s = sql();
  const ids = new Set(p.ids);
  let byPhoneOrEmail = 0;
  if (p.phones.length || p.emails.length) {
    const rows = await s<{ tg_user_id: string }[]>`
      SELECT DISTINCT tg_user_id::text FROM clients
      WHERE tg_user_id IS NOT NULL AND (
        EXISTS (SELECT 1 FROM unnest(phones) ph
          WHERE regexp_replace(ph, '\\D', '', 'g') = ANY(${p.phones}::text[]))
        OR EXISTS (SELECT 1 FROM unnest(emails) em WHERE lower(em) = ANY(${p.emails}::text[])))`;
    for (const r of rows) if (!ids.has(Number(r.tg_user_id))) byPhoneOrEmail++;
    for (const r of rows) ids.add(Number(r.tg_user_id));
  }
  const all = ids.size + p.usernames.length;
  if (!all) throw new Error("В списке не нашлось ни одного Telegram ID или @username");
  const title = input.title.trim().slice(0, 120) || "Участники чата";
  const listId = await s.begin(async (tx) => {
    const [l] = await tx<{ id: string }[]>`
      INSERT INTO pass_lists (title, basis, added_by, total)
      VALUES (${title}, ${basis}, ${input.actor}, ${all}) RETURNING id::text`;
    const idArr = [...ids].map(String);
    if (idArr.length)
      await tx`INSERT INTO pass_members (list_id, tg_user_id)
        SELECT ${l.id}::bigint, x::bigint FROM unnest(${idArr}::text[]) AS x`;
    if (p.usernames.length)
      await tx`INSERT INTO pass_members (list_id, username)
        SELECT ${l.id}::bigint, x FROM unnest(${p.usernames}::text[]) AS x`;
    return l.id;
  });
  return {
    listId,
    added: all,
    byPhoneOrEmail,
    unmatched: p.phones.length + p.emails.length - byPhoneOrEmail,
    unknown: p.unknown,
  };
}

export async function deleteList(id: string): Promise<boolean> {
  await ensurePassSchema();
  const rows = await sql()`DELETE FROM pass_lists WHERE id = ${id}::bigint RETURNING id`;
  return rows.length > 0;
}

/** The newest list someone is on, by their Telegram ID or @username. */
export async function listOf(userId: number, username?: string | null): Promise<string | null> {
  const u = (username ?? "").replace(/^@/, "").toLowerCase();
  const [r] = await sql()<{ list_id: string }[]>`
    SELECT list_id::text FROM pass_members
    WHERE tg_user_id = ${userId} OR (${u} <> '' AND username = ${u})
    ORDER BY list_id DESC LIMIT 1`;
  return r?.list_id ?? null;
}

// ---------- resources ----------

export type Resource = {
  id: string;
  chatId: string;
  title: string;
  kind: string;
  inviteLink: string;
  active: boolean;
};

const toResource = (r: {
  id: string;
  chat_id: string;
  title: string;
  kind: string;
  invite_link: string;
  active: boolean;
}): Resource => ({
  id: r.id,
  chatId: r.chat_id,
  title: r.title,
  kind: r.kind,
  inviteLink: r.invite_link,
  active: r.active,
});

export async function listResources(onlyActive = false): Promise<Resource[]> {
  await ensurePassSchema();
  const rows = await sql()<Parameters<typeof toResource>[0][]>`
    SELECT id::text, chat_id::text, title, kind, invite_link, active FROM pass_resources
    WHERE ${!onlyActive} OR active ORDER BY id`;
  return rows.map(toResource);
}

async function resourceByChat(chatId: number): Promise<Resource | null> {
  const [r] = await sql()<Parameters<typeof toResource>[0][]>`
    SELECT id::text, chat_id::text, title, kind, invite_link, active FROM pass_resources
    WHERE chat_id = ${chatId} AND active`;
  return r ? toResource(r) : null;
}

/** "@name", "t.me/name", a full link or "-100…" → what getChat accepts. */
export function chatRef(raw: string): string | number | null {
  const t = raw.trim();
  if (/^-?\d{5,16}$/.test(t)) return Number(t);
  const m = t.match(/^(?:https?:\/\/)?(?:t(?:elegram)?\.me\/)?@?([A-Za-z][A-Za-z0-9_]{3,31})\/?$/i);
  return m ? `@${m[1]}` : null;
}

export class PassError extends Error {}

/**
 * Register a channel or group. The bot must be its admin with the right to
 * add members; it makes its own join-request link there, so every entry
 * through it comes to the bot first.
 */
export async function addResource(api: Api, raw: string, actor: string): Promise<Resource> {
  await ensurePassSchema();
  const ref = chatRef(raw);
  if (ref === null) throw new PassError("Укажите @имя канала или группы, ссылку t.me или ID чата");
  const chat = await api.getChat(ref).catch(() => null);
  if (!chat)
    throw new PassError(
      "Бот не видит этот чат. Добавьте бота в канал или группу администратором и попробуйте снова",
    );
  if (chat.type === "private") throw new PassError("Это личный чат, нужен канал или группа");
  const me = await api.getMe();
  const member = await api.getChatMember(chat.id, me.id).catch(() => null);
  const canInvite =
    member?.status === "creator" || (member?.status === "administrator" && member.can_invite_users);
  if (!canInvite)
    throw new PassError(
      "Сделайте бота администратором с правом «Добавлять участников» (приглашать по ссылке)",
    );
  const link = await api.createChatInviteLink(chat.id, {
    name: LINK_NAME,
    creates_join_request: true,
  });
  const title = ("title" in chat && chat.title) || String(chat.id);
  const [row] = await sql()<Parameters<typeof toResource>[0][]>`
    INSERT INTO pass_resources (chat_id, title, kind, invite_link, added_by)
    VALUES (${chat.id}, ${title.slice(0, 120)}, ${chat.type}, ${link.invite_link}, ${actor})
    ON CONFLICT (chat_id) DO UPDATE SET title = EXCLUDED.title, kind = EXCLUDED.kind,
      invite_link = EXCLUDED.invite_link, active = true
    RETURNING id::text, chat_id::text, title, kind, invite_link, active`;
  return toResource(row);
}

export async function setResourceActive(id: string, active: boolean): Promise<boolean> {
  await ensurePassSchema();
  const rows = await sql()`UPDATE pass_resources SET active = ${active} WHERE id = ${id}::bigint
    RETURNING id`;
  return rows.length > 0;
}

// ---------- the showcase: one pinned post in the chat ----------

export function showcaseMessage(resources: Resource[]): {
  text: string;
  reply_markup: InlineKeyboard;
} {
  const kb = new InlineKeyboard();
  for (const r of resources) kb.url(`✦ ${r.title}`, r.inviteLink).row();
  return {
    text:
      "✦ <b>Trump Curves: закрытые пространства для участников чата</b>\n\n" +
      "Для вас вход открывается сразу, без ожидания и без вопросов: нажмите на нужное и подтвердите вступление. " +
      "Никто, кроме администраторов, не видит, куда вы вступили.\n\n" +
      "Если вы не в списке участников, заявку посмотрит менеджер.",
    reply_markup: kb,
  };
}

/**
 * Post the showcase in the chat (or update the one already there) and pin it
 * quietly. With no active resources there is nothing to show.
 */
export async function publishShowcase(
  api: Api,
  raw: string,
): Promise<{ chatId: string; messageId: number; updated: boolean }> {
  await ensurePassSchema();
  const ref = chatRef(raw);
  if (ref === null) throw new PassError("Укажите @имя чата, ссылку t.me или ID чата");
  const resources = await listResources(true);
  if (!resources.length) throw new PassError("Сначала добавьте хотя бы один ресурс");
  const chat = await api.getChat(ref).catch(() => null);
  if (!chat) throw new PassError("Бот не видит этот чат: добавьте его туда администратором");
  const msg = showcaseMessage(resources);
  const s = sql();
  const [prev] = await s<{ message_id: string }[]>`
    SELECT message_id::text FROM pass_showcase WHERE chat_id = ${chat.id}`;
  if (prev) {
    const ok = await api
      .editMessageText(chat.id, Number(prev.message_id), msg.text, {
        parse_mode: "HTML",
        reply_markup: msg.reply_markup,
      })
      .then(() => true)
      .catch((e) => /not modified/i.test(String((e as Error)?.message)));
    if (ok) {
      await s`UPDATE pass_showcase SET updated_at = now() WHERE chat_id = ${chat.id}`;
      return { chatId: String(chat.id), messageId: Number(prev.message_id), updated: true };
    }
  }
  const sent = await api.sendMessage(chat.id, msg.text, {
    parse_mode: "HTML",
    reply_markup: msg.reply_markup,
  });
  await api
    .pinChatMessage(chat.id, sent.message_id, { disable_notification: true })
    .catch(() => {});
  await s`
    INSERT INTO pass_showcase (chat_id, message_id) VALUES (${chat.id}, ${sent.message_id})
    ON CONFLICT (chat_id) DO UPDATE SET message_id = EXCLUDED.message_id, updated_at = now()`;
  return { chatId: String(chat.id), messageId: sent.message_id, updated: false };
}

/** After resources change, every showcase already posted follows. Best effort. */
export async function refreshShowcases(api: Api): Promise<void> {
  await ensurePassSchema();
  const rows = await sql()<{ chat_id: string }[]>`SELECT chat_id::text FROM pass_showcase`;
  for (const r of rows)
    await publishShowcase(api, r.chat_id).catch((e) =>
      console.error("[pass] showcase refresh failed:", (e as Error)?.message),
    );
}

// ---------- someone asks to join ----------

type From = { id: number; username?: string; first_name?: string; language_code?: string };

async function logEvent(
  resourceId: string,
  userId: number,
  kind: string,
  listId: string | null = null,
  actor: string | null = null,
) {
  await sql()`INSERT INTO pass_events (resource_id, tg_user_id, kind, list_id, actor)
    VALUES (${resourceId}::bigint, ${userId}, ${kind}, ${listId}::bigint, ${actor})`;
}

async function crmNote(userId: number, summary: string) {
  const [c] = await sql()<{ id: string }[]>`SELECT id FROM clients WHERE tg_user_id = ${userId}`;
  if (c) await addEvent(c.id, "pass", summary, "бот").catch(() => {});
}

const isRu = (lang?: string) => !lang || lang.toLowerCase().startsWith("ru");

/** The note a person on the list gets as they are let in. */
export function welcomeMessage(
  r: Resource,
  others: Resource[],
  firstName: string,
  lang?: string,
): { text: string; reply_markup: InlineKeyboard } {
  const ru = isRu(lang);
  const name = firstName.trim().split(/\s+/)[0] ?? "";
  const kb = new InlineKeyboard();
  for (const o of others.slice(0, OFFER_MAX)) kb.url(`✦ ${o.title}`, o.inviteLink).row();
  kb.text(ru ? "Не писать мне" : "Don’t write to me", "pass_quiet");
  const hello = ru
    ? name
      ? `${escapeHtml(name)}, добро пожаловать.`
      : "Добро пожаловать."
    : name
      ? `Welcome, ${escapeHtml(name)}.`
      : "Welcome.";
  const body = ru
    ? `Вход в «${escapeHtml(r.title)}» открыт сразу, без ожидания: вы участник нашего чата.`
    : `You are in “${escapeHtml(r.title)}” right away, no waiting: you are a member of our chat.`;
  const more = others.length
    ? ru
      ? "\n\nДля вас так же открыты и другие наши пространства, вход в один тап:"
      : "\n\nOur other spaces are open to you the same way, one tap each:"
    : "";
  return { text: `✦ ${hello} ${body}${more}`, reply_markup: kb };
}

export type JoinOutcome = "ignored" | "approved" | "held" | "blocked";

/**
 * A join request in a registered resource. On the list: a welcome (while
 * Telegram still lets the bot write) and instant entry. Not on the list:
 * the managers decide. The agency's stop lists hold anyone at the door.
 */
export async function handleJoinRequest(
  api: Api,
  req: { chat: { id: number }; from: From; user_chat_id?: number },
): Promise<JoinOutcome> {
  if (!dbAvailable()) return "ignored";
  await ensurePassSchema();
  const r = await resourceByChat(req.chat.id);
  if (!r) return "ignored";
  const u = req.from;
  const blocked =
    (await onStoplist(u.id).catch(() => false)) ||
    (await identitiesBlocked({ tgUserId: u.id }).catch(() => false));
  const listId = blocked ? null : await listOf(u.id, u.username);
  const who = `${escapeHtml(u.first_name || "Без имени")}${u.username ? ` · @${escapeHtml(u.username)}` : ""} · ID ${u.id}`;
  if (!listId) {
    await logEvent(r.id, u.id, blocked ? "blocked" : "held");
    await notifyAdmins(
      `🚪 <b>Заявка в «${escapeHtml(r.title)}»</b>\n${who}\n` +
        (blocked
          ? "⚠️ Этот человек в стоп-листе агентства. Решите сами, впускать ли его."
          : "Его нет в списке участников чата, поэтому он ждёт вашего решения."),
      new InlineKeyboard()
        .text("Впустить", `pass_ok:${r.id}:${u.id}`)
        .text("Отклонить", `pass_no:${r.id}:${u.id}`),
    ).catch((e) => console.error("[pass] notify failed:", e));
    return blocked ? "blocked" : "held";
  }
  // A username match learns the person's ID, so a later rename still counts.
  if (u.username)
    await sql()`UPDATE pass_members SET tg_user_id = ${u.id}
      WHERE username = ${u.username.toLowerCase()} AND tg_user_id IS NULL`;
  const [quiet] = await sql()`SELECT 1 FROM pass_quiet WHERE tg_user_id = ${u.id}`;
  if (!quiet) {
    const others = await notJoinedYet(u.id, r.id);
    const msg = welcomeMessage(r, others, u.first_name ?? "", u.language_code);
    // Before approving: Telegram lets the bot write to someone who never
    // opened it only while their request is pending.
    await api
      .sendMessage(req.user_chat_id ?? u.id, msg.text, {
        parse_mode: "HTML",
        reply_markup: msg.reply_markup,
      })
      .catch(() => {});
  }
  try {
    await api.approveChatJoinRequest(req.chat.id, u.id);
  } catch (e) {
    // Already decided (another admin, or they cancelled): nothing to count.
    console.warn("[pass] approve failed:", (e as Error)?.message);
    return "ignored";
  }
  await logEvent(r.id, u.id, "approved", listId);
  await crmNote(u.id, `Вошёл в «${r.title}» по списку участников чата`);
  return "approved";
}

/** Active resources this person has not been let into (or has left). */
async function notJoinedYet(userId: number, exceptId: string): Promise<Resource[]> {
  const all = await listResources(true);
  const rows = await sql()<{ resource_id: string; kind: string }[]>`
    SELECT DISTINCT ON (resource_id) resource_id::text, kind FROM pass_events
    WHERE tg_user_id = ${userId} AND kind IN ('approved', 'approved_manual', 'left')
    ORDER BY resource_id, at DESC, id DESC`;
  const inside = new Set(rows.filter((x) => x.kind !== "left").map((x) => x.resource_id));
  return all.filter((x) => x.id !== exceptId && !inside.has(x.id));
}

/** A manager's «Впустить» / «Отклонить» on a held request. */
export async function decideHeld(
  api: Api,
  resourceId: string,
  userId: number,
  ok: boolean,
  actor: string,
): Promise<"done" | "gone"> {
  await ensurePassSchema();
  const [r] = await sql()<{ chat_id: string; title: string }[]>`
    SELECT chat_id::text, title FROM pass_resources WHERE id = ${resourceId}::bigint`;
  if (!r) return "gone";
  try {
    if (ok) await api.approveChatJoinRequest(Number(r.chat_id), userId);
    else await api.declineChatJoinRequest(Number(r.chat_id), userId);
  } catch {
    return "gone";
  }
  await logEvent(resourceId, userId, ok ? "approved_manual" : "declined", null, actor);
  if (ok) await crmNote(userId, `Менеджер впустил в «${r.title}»`);
  return "done";
}

/** Someone let in left (or was removed from) a resource. */
export async function noteLeft(chatId: number, userId: number): Promise<boolean> {
  if (!dbAvailable()) return false;
  await ensurePassSchema();
  const r = await resourceByChat(chatId);
  if (!r) return false;
  const [came] = await sql()`SELECT 1 FROM pass_events WHERE resource_id = ${r.id}::bigint
    AND tg_user_id = ${userId} AND kind IN ('approved', 'approved_manual') LIMIT 1`;
  if (!came) return false;
  await logEvent(r.id, userId, "left");
  return true;
}

/** «Не писать мне» under a welcome. */
export async function setQuiet(userId: number): Promise<void> {
  await ensurePassSchema();
  await sql()`INSERT INTO pass_quiet (tg_user_id) VALUES (${userId}) ON CONFLICT DO NOTHING`;
  const { piiKeysReady, identityHash } = await import("./marketing/pii");
  if (!piiKeysReady()) return;
  const h = identityHash("tg_user_id", userId);
  if (!h) return;
  const { suppressHashes } = await import("./marketing/consent");
  await suppressHashes([{ kind: "tg_user_id", hash: h }], "opt_out_button").catch((e) =>
    console.error("[pass] stop list failed:", e),
  );
}

// ---------- results ----------

export type ResourceReport = Resource & {
  /** Let in at once because they were on the list. */
  byList: number;
  /** Let in by a manager. */
  byManager: number;
  /** Waiting for a manager right now. */
  waiting: number;
  left: number;
  /** Let in and still there. */
  stayed: number;
};

export type ListReport = {
  id: string;
  title: string;
  basis: string;
  addedBy: string;
  total: number;
  /** Members of this list let into at least one resource. */
  came: number;
  createdAt: string;
};

export type PassReport = {
  resources: ResourceReport[];
  lists: ListReport[];
  quiet: number;
  showcases: number;
};

/** Old personal data goes first, then the numbers. */
export async function purgePass(): Promise<void> {
  const s = sql();
  await s`DELETE FROM pass_lists WHERE created_at < now() - make_interval(days => ${LIST_KEEP_DAYS})`;
  await s`DELETE FROM pass_events WHERE at < now() - make_interval(days => ${EVENTS_KEEP_DAYS})`;
}

export async function passReport(): Promise<PassReport> {
  const empty: PassReport = { resources: [], lists: [], quiet: 0, showcases: 0 };
  if (!dbAvailable()) return empty;
  await ensurePassSchema();
  await purgePass().catch((e) => console.error("[pass] purge failed:", e));
  const s = sql();
  const resources = await listResources();
  const stats = await s<
    {
      resource_id: string;
      by_list: number;
      by_manager: number;
      waiting: number;
      left: number;
      stayed: number;
    }[]
  >`
    WITH last AS (
      SELECT DISTINCT ON (resource_id, tg_user_id) resource_id, tg_user_id, kind
      FROM pass_events ORDER BY resource_id, tg_user_id, at DESC, id DESC
    ), ever AS (
      SELECT resource_id, tg_user_id,
        bool_or(kind = 'approved') AS by_list,
        bool_or(kind = 'approved_manual') AS by_manager,
        bool_or(kind = 'left') AS has_left
      FROM pass_events GROUP BY resource_id, tg_user_id
    )
    SELECT e.resource_id::text,
      COUNT(*) FILTER (WHERE e.by_list)::int AS by_list,
      COUNT(*) FILTER (WHERE e.by_manager AND NOT e.by_list)::int AS by_manager,
      COUNT(*) FILTER (WHERE l.kind IN ('held', 'blocked'))::int AS waiting,
      COUNT(*) FILTER (WHERE l.kind = 'left')::int AS left,
      COUNT(*) FILTER (WHERE l.kind IN ('approved', 'approved_manual'))::int AS stayed
    FROM ever e JOIN last l USING (resource_id, tg_user_id)
    GROUP BY e.resource_id`;
  const byRes = new Map(stats.map((x) => [x.resource_id, x]));
  const lists = await s<
    {
      id: string;
      title: string;
      basis: string;
      added_by: string;
      total: number;
      came: number;
      created_at: Date;
    }[]
  >`
    SELECT l.id::text, l.title, l.basis, l.added_by, l.total, l.created_at,
      (SELECT COUNT(DISTINCT m.id)::int FROM pass_members m
        JOIN pass_events e ON e.tg_user_id = m.tg_user_id AND e.list_id = l.id
          AND e.kind = 'approved'
        WHERE m.list_id = l.id) AS came
    FROM pass_lists l ORDER BY l.id DESC LIMIT 20`;
  const [q] = await s<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM pass_quiet`;
  const [sc] = await s<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM pass_showcase`;
  return {
    resources: resources.map((r) => {
      const x = byRes.get(r.id);
      return {
        ...r,
        byList: x?.by_list ?? 0,
        byManager: x?.by_manager ?? 0,
        waiting: x?.waiting ?? 0,
        left: x?.left ?? 0,
        stayed: x?.stayed ?? 0,
      };
    }),
    lists: lists.map((l) => ({
      id: l.id,
      title: l.title,
      basis: l.basis,
      addedBy: l.added_by,
      total: l.total,
      came: l.came,
      createdAt: new Date(l.created_at).toISOString(),
    })),
    quiet: q?.n ?? 0,
    showcases: sc?.n ?? 0,
  };
}

/** The same results as a short bot message for the owner (/pass). */
export function reportText(r: PassReport): string {
  const pct = (a: number, b: number) => (b ? ` (${Math.round((a / b) * 100)}%)` : "");
  const lines = ["✦ <b>Пропуск по списку</b>"];
  if (!r.resources.length)
    lines.push("\nРесурсов пока нет: добавьте их в админке, раздел «Возврат из базы».");
  for (const x of r.resources) {
    lines.push(
      `\n<b>${escapeHtml(x.title)}</b>${x.active ? "" : " (выключен)"}\n` +
        `Вошли по списку: ${x.byList}, впустил менеджер: ${x.byManager}\n` +
        `Остались: ${x.stayed}, вышли: ${x.left}, ждут решения: ${x.waiting}`,
    );
  }
  for (const l of r.lists.slice(0, 5))
    lines.push(
      `\nСписок «${escapeHtml(l.title)}»: пришли ${l.came} из ${l.total}${pct(l.came, l.total)}`,
    );
  if (r.quiet) lines.push(`\nПопросили не писать: ${r.quiet}`);
  return lines.join("\n");
}
