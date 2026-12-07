import type { Api } from "grammy";
import { InlineKeyboard } from "grammy";
import { dbAvailable, sql } from "./db";
import { addEvent, ensureCrmSchema } from "./crm";
import { escapeHtml } from "./html";
import { notifyAdmins } from "./inquiry";
import { identitiesBlocked } from "./outreach-guard";
import { noteJob } from "./job-health";
import { onStoplist } from "./client-stoplist";
import { FRESH_DAYS } from "@/lib/freshness";

// «Пропуск по списку» and «Премьера»: people of our chat who already agreed to
// invitations get into the agency's other channels and groups by themselves,
// without a single mailing.
//
// A mailing is the wrong tool here: Telegram does not let a bot write first
// to someone who never opened it, and a mass message reads as spam. The one
// moment Telegram does let a bot speak to a stranger is a join request: from
// the tap until the request is decided. Everything here is built on that
// moment, the join request as a handshake:
//   1. The owner sends the list of chat members (Telegram IDs, @usernames)
//      once, in the admin panel or as a file to the bot.
//   2. Every resource (a channel or group where the bot is an admin) gets its
//      own join-request link; one pinned post in the chat (the showcase)
//      carries all of them, with live numbers.
//   3. Door: whoever is on the list is let in at once. Anyone else waits for
//      a manager's «Впустить» / «Отклонить».
//   4. Premiere: a new resource can instead gather its people first ("opens
//      when 50 are in" and/or at a set time). Requests wait in Telegram's own
//      queue, the showcase counts up, and at the moment it opens everyone is
//      let in together, so nobody walks into an empty room (the reason new
//      channels die) and the counter itself is the social proof that pulls
//      the next ones in. A premiere nobody joins is a demand test that cost
//      nothing: the owner sees which resource people want before building it.
//   5. Handshake: in that same moment the welcome asks one question, «какой
//      город вам ближе», and the answer opens the catalogue of that city in
//      the Mini App and lands on the client card. A chat member becomes a
//      client with a known city in two taps, which no broadcast can do.
//   6. Chain: the welcome offers the resources they are not in yet, so one
//      entrance leads to the next.
// The owner sees who came, who stayed, who left, who answered, per resource.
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
    // Premiere: gather people first, open to all of them at once.
    await s`ALTER TABLE pass_resources ADD COLUMN IF NOT EXISTS quorum INT`;
    await s`ALTER TABLE pass_resources ADD COLUMN IF NOT EXISTS opens_at TIMESTAMPTZ`;
    await s`ALTER TABLE pass_resources ADD COLUMN IF NOT EXISTS opened_at TIMESTAMPTZ`;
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
      CREATE TABLE IF NOT EXISTS pass_handshake (
        tg_user_id BIGINT PRIMARY KEY,
        city_slug TEXT NOT NULL,
        resource_id BIGINT,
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
  /** Premiere: opens when this many people from the list are waiting. */
  quorum: number | null;
  /** Premiere: opens at this time (ISO) whatever the count. */
  opensAt: string | null;
  openedAt: string | null;
};

type ResourceRow = {
  id: string;
  chat_id: string;
  title: string;
  kind: string;
  invite_link: string;
  active: boolean;
  quorum: number | null;
  opens_at: Date | null;
  opened_at: Date | null;
};

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

const toResource = (r: ResourceRow): Resource => ({
  id: r.id,
  chatId: r.chat_id,
  title: r.title,
  kind: r.kind,
  inviteLink: r.invite_link,
  active: r.active,
  quorum: r.quorum,
  opensAt: iso(r.opens_at),
  openedAt: iso(r.opened_at),
});

/** Still gathering its people for a premiere. */
export const gathering = (r: Pick<Resource, "quorum" | "opensAt" | "openedAt">) =>
  (r.quorum !== null || r.opensAt !== null) && r.openedAt === null;

export async function listResources(onlyActive = false): Promise<Resource[]> {
  await ensurePassSchema();
  const rows = await sql()<ResourceRow[]>`
    SELECT id::text, chat_id::text, title, kind, invite_link, active, quorum, opens_at, opened_at
    FROM pass_resources WHERE ${!onlyActive} OR active ORDER BY id`;
  return rows.map(toResource);
}

async function resourceById(id: string): Promise<Resource | null> {
  const [r] = await sql()<ResourceRow[]>`
    SELECT id::text, chat_id::text, title, kind, invite_link, active, quorum, opens_at, opened_at
    FROM pass_resources WHERE id = ${id}::bigint`;
  return r ? toResource(r) : null;
}

async function resourceByChat(chatId: number): Promise<Resource | null> {
  const [r] = await sql()<ResourceRow[]>`
    SELECT id::text, chat_id::text, title, kind, invite_link, active, quorum, opens_at, opened_at
    FROM pass_resources WHERE chat_id = ${chatId} AND active`;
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

export type Premiere = { quorum?: number | null; opensAt?: string | null };

function checkPremiere(p: Premiere): { quorum: number | null; opensAt: Date | null } {
  const quorum = p.quorum ? Math.round(p.quorum) : null;
  if (quorum !== null && (quorum < 2 || quorum > 100_000))
    throw new PassError("Порог премьеры: от 2 до 100 000 человек");
  const opensAt = p.opensAt ? new Date(p.opensAt) : null;
  if (opensAt && Number.isNaN(opensAt.getTime())) throw new PassError("Не понял дату открытия");
  if (opensAt && opensAt.getTime() < Date.now() - 60_000)
    throw new PassError("Дата открытия уже прошла");
  return { quorum, opensAt };
}

/**
 * Register a channel or group. The bot must be its admin with the right to
 * add members; it makes its own join-request link there, so every entry
 * through it comes to the bot first. With a quorum or a time it starts as a
 * premiere.
 */
export async function addResource(
  api: Api,
  raw: string,
  actor: string,
  premiere: Premiere = {},
): Promise<Resource> {
  await ensurePassSchema();
  const ref = chatRef(raw);
  if (ref === null) throw new PassError("Укажите @имя канала или группы, ссылку t.me или ID чата");
  const p = checkPremiere(premiere);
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
  const isPremiere = p.quorum !== null || p.opensAt !== null;
  const [row] = await sql()<ResourceRow[]>`
    INSERT INTO pass_resources (chat_id, title, kind, invite_link, added_by, quorum, opens_at)
    VALUES (${chat.id}, ${title.slice(0, 120)}, ${chat.type}, ${link.invite_link}, ${actor},
      ${p.quorum}, ${p.opensAt})
    ON CONFLICT (chat_id) DO UPDATE SET title = EXCLUDED.title, kind = EXCLUDED.kind,
      invite_link = EXCLUDED.invite_link, active = true,
      quorum = EXCLUDED.quorum, opens_at = EXCLUDED.opens_at,
      opened_at = CASE WHEN ${isPremiere} THEN NULL ELSE pass_resources.opened_at END
    RETURNING id::text, chat_id::text, title, kind, invite_link, active, quorum, opens_at, opened_at`;
  return toResource(row);
}

export async function setResourceActive(id: string, active: boolean): Promise<boolean> {
  await ensurePassSchema();
  const rows = await sql()`UPDATE pass_resources SET active = ${active} WHERE id = ${id}::bigint
    RETURNING id`;
  return rows.length > 0;
}

// ---------- the showcase: one pinned post in the chat ----------

const fmtWhen = (isoAt: string) =>
  new Date(isoAt).toLocaleString("ru-RU", {
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Moscow",
  });

/** A premiere's button: the live count is the invitation. */
export function premiereLabel(r: Resource, waiting: number): string {
  const parts: string[] = [];
  if (r.quorum) parts.push(`${waiting}/${r.quorum}`);
  else parts.push(`ждут ${waiting}`);
  if (r.opensAt) parts.push(`откроется ${fmtWhen(r.opensAt)}`);
  return `✦ ${r.title} · ${parts.join(" · ")}`;
}

export function showcaseMessage(
  resources: Resource[],
  waiting: Map<string, number> = new Map(),
): { text: string; reply_markup: InlineKeyboard } {
  const kb = new InlineKeyboard();
  for (const r of resources)
    kb.url(
      gathering(r) ? premiereLabel(r, waiting.get(r.id) ?? 0) : `✦ ${r.title}`,
      r.inviteLink,
    ).row();
  const premiere = resources.some(gathering)
    ? "\n\nГде стоит счётчик, идёт сбор: пространство откроется всем записавшимся одновременно, " +
      "как только наберётся нужное число, чтобы внутри сразу было живо. Записаться можно уже сейчас."
    : "";
  return {
    text:
      "✦ <b>Trump Curves: закрытые пространства для участников чата</b>\n\n" +
      "Для вас вход открывается сразу, без ожидания и без вопросов: нажмите на нужное и подтвердите вступление. " +
      "Никто, кроме администраторов, не видит, куда вы вступили." +
      premiere +
      "\n\nЕсли вы не в списке участников, заявку посмотрит менеджер.",
    reply_markup: kb,
  };
}

/** People from the list waiting for each premiere. */
async function waitingCounts(): Promise<Map<string, number>> {
  const rows = await sql()<{ resource_id: string; n: number }[]>`
    SELECT resource_id::text, COUNT(*)::int AS n FROM (
      SELECT DISTINCT ON (resource_id, tg_user_id) resource_id, kind FROM pass_events
      ORDER BY resource_id, tg_user_id, at DESC, id DESC) last
    WHERE kind = 'waiting' GROUP BY resource_id`;
  return new Map(rows.map((r) => [r.resource_id, r.n]));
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
  const msg = showcaseMessage(resources, await waitingCounts());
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

/** A premiere's counter moves with every request; at most every 15 seconds. */
const SHOWCASE_EVERY_MS = 15_000;
let lastShowcase = 0;
let showcaseTimer: ReturnType<typeof setTimeout> | null = null;

function refreshShowcasesSoon(api: Api): void {
  if (showcaseTimer) return;
  const wait = Math.max(0, lastShowcase + SHOWCASE_EVERY_MS - Date.now());
  showcaseTimer = setTimeout(() => {
    showcaseTimer = null;
    lastShowcase = Date.now();
    void refreshShowcases(api).catch(() => {});
  }, wait);
  showcaseTimer.unref?.();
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

/** Cities offered in the handshake: those with a catalogue, at most six. */
export type CityChoice = { slug: string; name: string };
const CITY_MAX = 6;

async function cityChoices(): Promise<CityChoice[]> {
  const { CITIES } = await import("@/lib/cities");
  // Cities with published public profiles first; the built-in order otherwise.
  const rows = await sql()<{ city_slug: string; n: number }[]>`
    SELECT city_slug, COUNT(*)::int AS n FROM profiles
    WHERE status = 'published' AND NOT private
      AND updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
      AND updated_at <= now()
    GROUP BY city_slug ORDER BY n DESC`.catch(() => [] as { city_slug: string; n: number }[]);
  const order = new Map(rows.map((r, i) => [r.city_slug, i]));
  const live = CITIES.filter((c) => order.size === 0 || order.has(c.slug));
  live.sort((a, b) => (order.get(a.slug) ?? 99) - (order.get(b.slug) ?? 99));
  return live.slice(0, CITY_MAX).map((c) => ({ slug: c.slug, name: c.ru }));
}

function handshakeRows(kb: InlineKeyboard, cities: CityChoice[], resourceId: string) {
  cities.forEach((c, i) => {
    kb.text(c.name, `pass_city:${resourceId}:${c.slug}`);
    if (i % 2 === 1) kb.row();
  });
  if (cities.length % 2 === 1) kb.row();
}

/** The note a person on the list gets as they are let in (or join a premiere). */
export function welcomeMessage(
  r: Resource,
  others: Resource[],
  firstName: string,
  lang?: string,
  opts: { waiting?: number; cities?: CityChoice[] } = {},
): { text: string; reply_markup: InlineKeyboard } {
  const ru = isRu(lang);
  const name = firstName.trim().split(/\s+/)[0] ?? "";
  const kb = new InlineKeyboard();
  const cities = ru ? (opts.cities ?? []) : [];
  handshakeRows(kb, cities, r.id);
  for (const o of others.slice(0, OFFER_MAX)) kb.url(`✦ ${o.title}`, o.inviteLink).row();
  kb.text(ru ? "Не писать мне" : "Don’t write to me", "pass_quiet");
  const hello = ru
    ? name
      ? `${escapeHtml(name)}, добро пожаловать.`
      : "Добро пожаловать."
    : name
      ? `Welcome, ${escapeHtml(name)}.`
      : "Welcome.";
  const t = escapeHtml(r.title);
  let body: string;
  if (gathering(r)) {
    const count = r.quorum ? `${opts.waiting ?? 0} из ${r.quorum}` : `${opts.waiting ?? 0}`;
    const when = r.opensAt ? ` Откроется не позже ${fmtWhen(r.opensAt)}.` : "";
    body = ru
      ? `Вы записаны на премьеру «${t}»: сейчас ${count}. Как только наберёмся, откроем всем сразу, ` +
        `чтобы внутри с первой минуты было живо. Ничего делать не нужно, вход появится сам.${when}`
      : `You are on the list for the premiere of “${t}”. It opens to everyone at once when enough people gather; nothing else to do.`;
  } else {
    body = ru
      ? `Вход в «${t}» открыт сразу, без ожидания: вы участник нашего чата.`
      : `You are in “${t}” right away, no waiting: you are a member of our chat.`;
  }
  const ask = cities.length
    ? "\n\nОдин вопрос, чтобы показывать вам только нужное: какой город вам ближе?"
    : "";
  const more = others.length
    ? ru
      ? "\n\nДля вас так же открыты и другие наши пространства, вход в один тап:"
      : "\n\nOur other spaces are open to you the same way, one tap each:"
    : "";
  return { text: `✦ ${hello} ${body}${ask}${more}`, reply_markup: kb };
}

export type JoinOutcome = "ignored" | "approved" | "waiting" | "held" | "blocked";

/**
 * A join request in a registered resource. On the list: a welcome (while
 * Telegram still lets the bot write) and instant entry, or a place in the
 * premiere's queue. Not on the list: the managers decide. The agency's stop
 * lists hold anyone at the door.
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
  const wave = gathering(r);
  if (wave) await logEvent(r.id, u.id, "waiting", listId);
  const waiting = wave ? ((await waitingCounts()).get(r.id) ?? 0) : 0;
  const [quiet] = await sql()`SELECT 1 FROM pass_quiet WHERE tg_user_id = ${u.id}`;
  if (!quiet) {
    const [answered] = await sql()`SELECT 1 FROM pass_handshake WHERE tg_user_id = ${u.id}`;
    const others = await notJoinedYet(u.id, r.id);
    const msg = welcomeMessage(r, others, u.first_name ?? "", u.language_code, {
      waiting,
      cities: answered ? [] : await cityChoices(),
    });
    // Before approving: Telegram lets the bot write to someone who never
    // opened it only while their request is pending.
    await api
      .sendMessage(req.user_chat_id ?? u.id, msg.text, {
        parse_mode: "HTML",
        reply_markup: msg.reply_markup,
      })
      .catch(() => {});
  }
  if (wave) {
    refreshShowcasesSoon(api);
    if (r.quorum && waiting >= r.quorum)
      void openPremiere(api, r.id).catch((e) => console.error("[pass] premiere failed:", e));
    return "waiting";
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
    WHERE tg_user_id = ${userId} AND kind IN ('approved', 'approved_manual', 'waiting', 'left')
    ORDER BY resource_id, at DESC, id DESC`;
  const inside = new Set(rows.filter((x) => x.kind !== "left").map((x) => x.resource_id));
  return all.filter((x) => x.id !== exceptId && !inside.has(x.id));
}

// ---------- premiere: everyone in at once ----------

/** Telegram's bulk pace: well under its 30 requests a second. */
const OPEN_PAUSE_MS = 60;

export type PremiereResult = { opened: boolean; approved: number; gone: number };

/**
 * Open a premiere: let in everyone from the list who is waiting, at once, and
 * greet them inside so the room starts alive. Claimed in the database, so two
 * triggers (the last request and the timer) never open it twice.
 */
export async function openPremiere(
  api: Api,
  resourceId: string,
  opts: { pauseMs?: number } = {},
): Promise<PremiereResult> {
  await ensurePassSchema();
  const s = sql();
  const [claimed] = await s<{ chat_id: string; title: string }[]>`
    UPDATE pass_resources SET opened_at = now()
    WHERE id = ${resourceId}::bigint AND opened_at IS NULL
      AND (quorum IS NOT NULL OR opens_at IS NOT NULL)
    RETURNING chat_id::text, title`;
  if (!claimed) return { opened: false, approved: 0, gone: 0 };
  const people = await s<{ tg_user_id: string; list_id: string | null }[]>`
    SELECT tg_user_id::text, list_id::text FROM (
      SELECT DISTINCT ON (tg_user_id) tg_user_id, list_id, kind FROM pass_events
      WHERE resource_id = ${resourceId}::bigint ORDER BY tg_user_id, at DESC, id DESC) last
    WHERE kind = 'waiting'`;
  let approved = 0;
  let gone = 0;
  const chatId = Number(claimed.chat_id);
  for (const p of people) {
    const userId = Number(p.tg_user_id);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await api.approveChatJoinRequest(chatId, userId);
        await logEvent(resourceId, userId, "approved", p.list_id);
        approved++;
        break;
      } catch (e) {
        const retry = (e as { parameters?: { retry_after?: number } })?.parameters?.retry_after;
        if (retry && attempt < 2) {
          await new Promise((r) => setTimeout(r, retry * 1000));
          continue;
        }
        // They cancelled the request or left Telegram meanwhile.
        await logEvent(resourceId, userId, "gone", p.list_id);
        gone++;
        break;
      }
    }
    if (opts.pauseMs !== 0) await new Promise((r) => setTimeout(r, opts.pauseMs ?? OPEN_PAUSE_MS));
  }
  if (approved)
    await api
      .sendMessage(
        chatId,
        `✦ <b>Премьера: «${escapeHtml(claimed.title)}» открыт.</b>\n\n` +
          `Вместе с вами сейчас вошли ${approved} человек из нашего чата. Добро пожаловать.`,
        { parse_mode: "HTML" },
      )
      .catch(() => {});
  await refreshShowcases(api).catch(() => {});
  await notifyAdmins(
    `🎬 <b>Премьера «${escapeHtml(claimed.title)}» открыта</b>\nВпущено разом: ${approved}` +
      (gone ? `, не дождались: ${gone}` : ""),
  ).catch(() => {});
  return { opened: true, approved, gone };
}

/** Premieres whose time has come. Called by the scheduler. */
export async function openDuePremieres(api: Api): Promise<number> {
  if (!dbAvailable()) return 0;
  await ensurePassSchema();
  const due = await sql()<{ id: string }[]>`
    SELECT id::text FROM pass_resources
    WHERE active AND opened_at IS NULL AND opens_at IS NOT NULL AND opens_at <= now()`;
  let n = 0;
  for (const r of due) if ((await openPremiere(api, r.id)).opened) n++;
  return n;
}

let premiereTimer: ReturnType<typeof setInterval> | undefined;

export function startPassJobs(): void {
  const token = process.env.BOT_TOKEN?.trim();
  if (premiereTimer || !token || !dbAvailable()) return;
  const tick = async () => {
    const { withDistributedJobLock } = await import("./distributed-job-lock");
    const { Api: BotApi } = await import("grammy");
    const result = await withDistributedJobLock("pass:premieres", () =>
      openDuePremieres(new BotApi(token)),
    );
    if (result.acquired) noteJob("premieres");
  };
  premiereTimer = setInterval(
    () =>
      void tick().catch((e) => {
        noteJob("premieres", e);
        console.error("[pass] premiere tick failed:", e);
      }),
    60_000,
  );
  premiereTimer.unref?.();
}

// ---------- handshake: one question, a city, the catalogue ----------

/**
 * The answer to «какой город вам ближе». Saved for the client card, and the
 * welcome turns into the doorway to that city's catalogue in the Mini App.
 */
export async function answerCity(
  userId: number,
  resourceId: string,
  slug: string,
): Promise<{
  city: string;
  ruIn: string;
  catalogUrl: string | null;
  others: Resource[];
} | null> {
  await ensurePassSchema();
  const { CITIES } = await import("@/lib/cities");
  const city = CITIES.find((c) => c.slug === slug);
  if (!city) return null;
  const s = sql();
  await s`
    INSERT INTO pass_handshake (tg_user_id, city_slug, resource_id)
    VALUES (${userId}, ${slug}, ${resourceId}::bigint)
    ON CONFLICT (tg_user_id) DO UPDATE SET city_slug = EXCLUDED.city_slug, at = now()`;
  await s`UPDATE clients SET city = ${city.ru} WHERE tg_user_id = ${userId} AND COALESCE(city, '') = ''`;
  await crmNote(userId, `Назвал город при входе в ресурс: ${city.ru}`);
  const { webAppUrl } = await import("./webapp-url");
  const base = webAppUrl();
  return {
    city: city.ru,
    ruIn: city.ruIn,
    catalogUrl: base ? `${base}/cities/${slug}` : null,
    // The chain goes on: the doors they are not behind yet stay under the note.
    others: (await notJoinedYet(userId, resourceId)).slice(0, OFFER_MAX),
  };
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
  const r = await resourceById(resourceId);
  if (!r) return "gone";
  try {
    if (ok) await api.approveChatJoinRequest(Number(r.chatId), userId);
    else await api.declineChatJoinRequest(Number(r.chatId), userId);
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

// ---------- zero setup: the bot is made an admin somewhere ----------

/** Default threshold offered for a premiere started from the setup card. */
export const SETUP_QUORUM = 30;

type ChatLite = { id: number; type: string; title?: string };
type BotMember = { status: string; can_invite_users?: boolean };

/**
 * The bot was made an admin of a channel or group: the owner gets one card
 * there and then: make it a resource, a premiere, or the home chat with the
 * showcase. Nothing to type in the admin panel. Removed from a resource, it
 * is switched off so the showcase never carries a dead door.
 */
export async function botMembershipChanged(
  api: Api,
  chat: ChatLite,
  was: BotMember,
  now: BotMember,
  by: { id: number; username?: string; first_name?: string },
): Promise<"offered" | "switched_off" | "ignored"> {
  if (!dbAvailable() || chat.type === "private") return "ignored";
  await ensurePassSchema();
  const s = sql();
  const wasAdmin = was.status === "administrator" || was.status === "creator";
  const isAdmin = now.status === "administrator" || now.status === "creator";
  const title = chat.title || String(chat.id);
  const { ownerIds } = await import("./telegram-auth");
  const owners = ownerIds();
  if (!isAdmin && (now.status === "left" || now.status === "kicked" || wasAdmin)) {
    const off = await s<{ id: string }[]>`
      UPDATE pass_resources SET active = false WHERE chat_id = ${chat.id} AND active RETURNING id::text`;
    if (!off.length) return "ignored";
    await refreshShowcases(api).catch(() => {});
    for (const id of owners)
      await api
        .sendMessage(
          id,
          `⚠️ Бот больше не администратор в «${escapeHtml(title)}». Ресурс выключен и убран из витрины, ` +
            "чтобы гости не упирались в нерабочую ссылку. Верните боту права, и он предложит включить его снова.",
          { parse_mode: "HTML" },
        )
        .catch(() => {});
    return "switched_off";
  }
  if (!isAdmin || wasAdmin) return "ignored";
  const [known] = await s`SELECT 1 FROM pass_resources WHERE chat_id = ${chat.id} AND active
    UNION ALL SELECT 1 FROM pass_showcase WHERE chat_id = ${chat.id}`;
  if (known) return "ignored";
  const canInvite = now.status === "creator" || !!now.can_invite_users;
  const kb = new InlineKeyboard();
  if (canInvite)
    kb.text("Сделать ресурсом", `pass_setup:res:${chat.id}`)
      .row()
      .text(`Премьера: открыть при ${SETUP_QUORUM}`, `pass_setup:wave:${chat.id}`)
      .row();
  if (chat.type !== "channel")
    kb.text("Это наш чат: повесить витрину", `pass_setup:home:${chat.id}`).row();
  kb.text("Не трогать", `pass_setup:no:${chat.id}`);
  const who = by.username ? `@${escapeHtml(by.username)}` : escapeHtml(by.first_name || "кто-то");
  const text =
    `✦ <b>Бот стал администратором в «${escapeHtml(title)}»</b> (добавил ${who}).\n\n` +
    "Что с ним сделать?\n" +
    "• <b>Ресурс</b>: участники из ваших списков будут входить сюда сразу, без ожидания.\n" +
    `• <b>Премьера</b>: заявки копятся, счётчик в витрине растёт, и при ${SETUP_QUORUM} записавшихся бот впустит всех разом.\n` +
    (chat.type !== "channel"
      ? "• <b>Наш чат</b>: бот закрепит здесь витрину со входами во все ресурсы.\n"
      : "") +
    (canInvite ? "" : "\nЧтобы сделать его ресурсом, дайте боту право «Добавлять участников».");
  for (const id of owners)
    await api.sendMessage(id, text, { parse_mode: "HTML", reply_markup: kb }).catch(() => {});
  return "offered";
}

export type SetupAction = "res" | "wave" | "home" | "no";

/** The owner's answer on the setup card. Returns the line that replaces the card. */
export async function applySetup(
  api: Api,
  action: SetupAction,
  chatId: number,
  actor: string,
): Promise<string> {
  if (action === "no") return "Хорошо, этот чат бот не трогает.";
  try {
    if (action === "home") {
      await publishShowcase(api, String(chatId));
      return "✦ Витрина опубликована и закреплена. Новые ресурсы будут появляться в ней сами.";
    }
    const r = await addResource(
      api,
      String(chatId),
      actor,
      action === "wave" ? { quorum: SETUP_QUORUM } : {},
    );
    await refreshShowcases(api).catch(() => {});
    const [home] = await sql()`SELECT 1 FROM pass_showcase LIMIT 1`;
    const tail = home
      ? " Кнопка уже появилась в витрине."
      : " Витрины ещё нет: сделайте ботом админа в вашем чате, и он предложит её повесить.";
    return action === "wave"
      ? `✦ «${r.title}»: идёт сбор на премьеру, откроем при ${SETUP_QUORUM} записавшихся.${tail}`
      : `✦ «${r.title}» подключён: участники из списков входят сразу.${tail}`;
  } catch (e) {
    if (e instanceof PassError) return e.message;
    console.error("[pass] setup failed:", e);
    return "Не получилось. Проверьте права бота и попробуйте ещё раз из админки.";
  }
}

// ---------- money: requests and paid access from those who came ----------

export type Money = { people: number; requests: number; paid: number };

/**
 * Of the people in `since` (user id → the moment they came), how many sent a
 * request and how many paid for access after that moment.
 */
export async function moneyOf(rows: { tg_user_id: string; since: Date }[]): Promise<Money> {
  if (!rows.length) return { people: 0, requests: 0, paid: 0 };
  const s = sql();
  const ids = rows.map((r) => r.tg_user_id);
  const at = rows.map((r) => new Date(r.since).toISOString());
  const [pay] = await s<{ a: string | null; b: string | null }[]>`
    SELECT to_regclass('club_payments')::text AS a, to_regclass('club_manual_orders')::text AS b`;
  const paid =
    pay?.a && pay?.b
      ? s`(EXISTS (SELECT 1 FROM club_payments p WHERE p.tg_user_id = x.uid
            AND p.status = 'paid' AND p.created_at >= x.since)
          OR EXISTS (SELECT 1 FROM club_manual_orders o WHERE o.tg_user_id = x.uid
            AND o.status = 'paid' AND o.updated_at >= x.since))`
      : s`false`;
  const [r] = await s<{ requests: number; paid: number }[]>`
    WITH x AS (
      SELECT u::bigint AS uid, t::timestamptz AS since
      FROM unnest(${ids}::text[], ${at}::text[]) AS z(u, t)
    )
    SELECT
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM leads l WHERE l.tg_user_id = x.uid
        AND l.created_at >= x.since))::int AS requests,
      COUNT(*) FILTER (WHERE ${paid})::int AS paid
    FROM x`;
  return { people: rows.length, requests: r?.requests ?? 0, paid: r?.paid ?? 0 };
}

// ---------- results ----------

export type ResourceReport = Resource & {
  /** Let in because they were on the list (at once or at the premiere). */
  byList: number;
  /** Let in by a manager. */
  byManager: number;
  /** Not on the list, waiting for a manager right now. */
  held: number;
  /** On the list, waiting for the premiere. */
  gatheringNow: number;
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
  /** Handshake: who named a city, and which. */
  answered: number;
  cities: { city: string; n: number }[];
  /** Of those who answered, how many opened the bot or the Mini App afterwards. */
  cameToBot: number;
  /** Everyone let in (by list or by a manager): requests and paid access after entry. */
  money: Money;
};

/** Old personal data goes first, then the numbers. */
export async function purgePass(): Promise<void> {
  const s = sql();
  await s`DELETE FROM pass_lists WHERE created_at < now() - make_interval(days => ${LIST_KEEP_DAYS})`;
  await s`DELETE FROM pass_events WHERE at < now() - make_interval(days => ${EVENTS_KEEP_DAYS})`;
  await s`DELETE FROM pass_handshake WHERE at < now() - make_interval(days => ${EVENTS_KEEP_DAYS})`;
}

export async function passReport(): Promise<PassReport> {
  const empty: PassReport = {
    resources: [],
    lists: [],
    quiet: 0,
    showcases: 0,
    answered: 0,
    cities: [],
    cameToBot: 0,
    money: { people: 0, requests: 0, paid: 0 },
  };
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
      held: number;
      gathering: number;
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
        bool_or(kind = 'approved_manual') AS by_manager
      FROM pass_events GROUP BY resource_id, tg_user_id
    )
    SELECT e.resource_id::text,
      COUNT(*) FILTER (WHERE e.by_list)::int AS by_list,
      COUNT(*) FILTER (WHERE e.by_manager AND NOT e.by_list)::int AS by_manager,
      COUNT(*) FILTER (WHERE l.kind IN ('held', 'blocked'))::int AS held,
      COUNT(*) FILTER (WHERE l.kind = 'waiting')::int AS gathering,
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
          AND e.kind IN ('approved', 'waiting')
        WHERE m.list_id = l.id) AS came
    FROM pass_lists l ORDER BY l.id DESC LIMIT 20`;
  const [q] = await s<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM pass_quiet`;
  const [sc] = await s<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM pass_showcase`;
  const { CITIES } = await import("@/lib/cities");
  const cityRows = await s<{ city_slug: string; n: number }[]>`
    SELECT city_slug, COUNT(*)::int AS n FROM pass_handshake GROUP BY city_slug ORDER BY n DESC`;
  const [bot] = await s<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM pass_handshake h JOIN clients c ON c.tg_user_id = h.tg_user_id
    WHERE c.last_seen_at >= h.at`;
  const entered = await s<{ tg_user_id: string; since: Date }[]>`
    SELECT tg_user_id::text, min(at) AS since FROM pass_events
    WHERE kind IN ('approved', 'approved_manual') GROUP BY tg_user_id`;
  const money = await moneyOf(entered);
  return {
    resources: resources.map((r) => {
      const x = byRes.get(r.id);
      return {
        ...r,
        byList: x?.by_list ?? 0,
        byManager: x?.by_manager ?? 0,
        held: x?.held ?? 0,
        gatheringNow: x?.gathering ?? 0,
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
    answered: cityRows.reduce((a, r) => a + r.n, 0),
    cities: cityRows.map((r) => ({
      city: CITIES.find((c) => c.slug === r.city_slug)?.ru ?? r.city_slug,
      n: r.n,
    })),
    cameToBot: bot?.n ?? 0,
    money,
  };
}

/** The same results as a short bot message for the owner (/pass). */
export function reportText(r: PassReport): string {
  const pct = (a: number, b: number) => (b ? ` (${Math.round((a / b) * 100)}%)` : "");
  const lines = ["✦ <b>Пропуск по списку</b>"];
  if (!r.resources.length)
    lines.push("\nРесурсов пока нет: добавьте их в админке, раздел «Возврат из базы».");
  for (const x of r.resources) {
    const head = `\n<b>${escapeHtml(x.title)}</b>${x.active ? "" : " (выключен)"}`;
    if (gathering(x))
      lines.push(
        `${head} · премьера\nЗаписались: ${x.gatheringNow}${x.quorum ? ` из ${x.quorum}` : ""}` +
          (x.opensAt ? `, откроется ${fmtWhen(x.opensAt)}` : ""),
      );
    else
      lines.push(
        `${head}\nВошли по списку: ${x.byList}, впустил менеджер: ${x.byManager}\n` +
          `Остались: ${x.stayed}, вышли: ${x.left}, ждут решения: ${x.held}`,
      );
  }
  for (const l of r.lists.slice(0, 5))
    lines.push(
      `\nСписок «${escapeHtml(l.title)}»: пришли ${l.came} из ${l.total}${pct(l.came, l.total)}`,
    );
  if (r.answered)
    lines.push(
      `\nНазвали город: ${r.answered} (${r.cities
        .slice(0, 3)
        .map((c) => `${escapeHtml(c.city)} ${c.n}`)
        .join(", ")}), потом открыли бота или каталог: ${r.cameToBot}`,
    );
  if (r.money.people)
    lines.push(
      `\nИз ${r.money.people} вошедших оставили заявку: ${r.money.requests}${pct(r.money.requests, r.money.people)}, ` +
        `оплатили доступ: ${r.money.paid}${pct(r.money.paid, r.money.people)}`,
    );
  if (r.quiet) lines.push(`\nПопросили не писать: ${r.quiet}`);
  return lines.join("\n");
}
