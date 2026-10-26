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

export async function newcomerDigestEnabled(): Promise<boolean> {
  const s = await getSettings().catch(() => ({}) as Record<string, string>);
  return (s[DIGEST_SETTING] ?? "").trim() !== "0";
}

/** One newcomer as managers see them: who, where from, what they did. */
export type Newcomer = {
  clientId: string;
  tgUserId: number;
  name: string;
  username: string | null;
  startParam: string | null;
  hoursSinceStart: number;
  viewed: string[];
  looked: boolean;
  answered: boolean;
  requested: boolean;
  withAccess: boolean;
};

export type NewcomerDigest = {
  started: number;
  answered: number;
  looked: number;
  requested: number;
  withAccess: number;
  /** Who needs a manager first: no request and no manager's word yet. */
  people: Newcomer[];
};

/** How many people get their own card under the summary. */
export const CARDS_SHOWN = 8;
/** How many people the summary lists by name. */
export const LISTED = 20;

type PersonRow = {
  id: string;
  tg_user_id: number;
  display_name: string;
  tg_username: string | null;
  start_param: string | null;
  h_start: number;
  looked: boolean;
  answered: boolean;
  requested: boolean;
  with_access: boolean;
};

function personQuery(where: ReturnType<ReturnType<typeof sql>>, limit: number) {
  const s = sql();
  return s<PersonRow[]>`
    SELECT c.id, c.tg_user_id, c.display_name, c.tg_username, c.start_param,
      EXTRACT(EPOCH FROM now() - c.bot_started_at) / 3600 AS h_start,
      EXISTS (SELECT 1 FROM client_events e
        WHERE e.client_id = c.id AND e.kind IN ('app_open', 'profile_view')) AS looked,
      EXISTS (SELECT 1 FROM client_messages m
        WHERE m.client_id = c.id AND m.direction = 'out' AND m.author IS NOT NULL) AS answered,
      EXISTS (SELECT 1 FROM leads l
        WHERE l.client_id = c.id OR l.tg_user_id = c.tg_user_id) AS requested,
      EXISTS (SELECT 1 FROM club_access a
        WHERE a.tg_user_id = c.tg_user_id AND a.expires_at > now()) AS with_access
    FROM clients c
    WHERE c.tg_user_id IS NOT NULL AND ${where}
    ORDER BY c.bot_started_at DESC
    LIMIT ${limit}`;
}

async function toNewcomer(r: PersonRow): Promise<Newcomer> {
  const views = await sql()<{ summary: string }[]>`
    SELECT summary FROM client_events WHERE client_id = ${r.id} AND kind = 'profile_view'
    ORDER BY created_at DESC LIMIT 20`;
  return {
    clientId: r.id,
    tgUserId: Number(r.tg_user_id),
    name: r.display_name || "без имени",
    username: r.tg_username,
    startParam: r.start_param,
    hoursSinceStart: Number(r.h_start),
    viewed: viewedProfiles(views.map((v) => v.summary)),
    looked: r.looked,
    answered: r.answered,
    requested: r.requested,
    withAccess: r.with_access,
  };
}

/** One client for a card opened from the summary. */
export async function getNewcomer(clientId: string): Promise<Newcomer | null> {
  if (!dbAvailable()) return null;
  await ensureCrmSchema();
  await ensureClubSchema();
  const [r] = await personQuery(sql()`c.id = ${clientId}`, 1);
  return r ? toNewcomer(r) : null;
}

/** Needs a manager first: no request, no manager's word, interest shown. */
function priority(p: Newcomer): number {
  if (p.requested || p.withAccess) return 3;
  if (p.answered) return 2;
  return p.looked ? 0 : 1;
}

export async function getNewcomerDigest(): Promise<NewcomerDigest | null> {
  if (!dbAvailable()) return null;
  await ensureCrmSchema();
  await ensureClubSchema();
  const s = sql();
  const admins = adminIds();
  const notAdmin = s`NOT (c.tg_user_id = ANY(${admins.length ? admins : [0]}::bigint[]))`;
  // The day's newcomers, and earlier ones of the last days who still wait.
  const rows = await personQuery(
    s`${notAdmin} AND c.status <> 'blocked' AND (
      c.bot_started_at > now() - interval '24 hours'
      OR (c.bot_started_at > now() - make_interval(days => ${WAITING_DAYS})
        AND c.bot_blocked_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.client_id = c.id OR l.tg_user_id = c.tg_user_id)
        AND NOT EXISTS (SELECT 1 FROM client_messages m
          WHERE m.client_id = c.id AND m.direction = 'out' AND m.author IS NOT NULL)
        AND EXISTS (SELECT 1 FROM client_events e
          WHERE e.client_id = c.id AND e.kind IN ('app_open', 'profile_view', 'bot_message'))))`,
    200,
  );
  const people = await Promise.all(rows.map(toNewcomer));
  const day = people.filter((p) => p.hoursSinceStart <= 24);
  people.sort((a, b) => priority(a) - priority(b) || a.hoursSinceStart - b.hoursSinceStart);
  return {
    started: day.length,
    answered: day.filter((p) => p.answered).length,
    looked: day.filter((p) => p.looked).length,
    requested: day.filter((p) => p.requested).length,
    withAccess: day.filter((p) => p.withAccess).length,
    people,
  };
}

function since(hours: number): string {
  if (hours < 1) return "меньше часа назад";
  if (hours < 24) return `${Math.floor(hours)} ч назад`;
  return `${Math.floor(hours / 24)} дн. назад`;
}

/** Short marks of what a newcomer did, for the list line. */
function marks(p: Newcomer): string {
  if (p.withAccess) return "🔑 доступ открыт";
  if (p.requested) return "📩 заявка есть";
  if (p.answered) return "💬 менеджер писал";
  return p.looked ? "🔥 смотрел, ждёт ответа" : "ничего не смотрел";
}

function who(p: Newcomer): string {
  return (
    `<b>${esc(p.name)}</b>` +
    (p.username ? ` @${esc(p.username)}` : "") +
    ` · <code>${p.tgUserId}</code>`
  );
}

/** The summary text, or null when there is nothing to report. */
export function newcomerDigestText(d: NewcomerDigest): string | null {
  if (!d.started && !d.people.length) return null;
  const lines = [
    "🌱 <b>Новички за сутки</b>",
    `Пришли в бот: <b>${d.started}</b>`,
    `Смотрели анкеты или приложение: ${d.looked}`,
    `Получили ответ менеджера: ${d.answered}`,
    `Отправили заявку: ${d.requested}`,
    `С открытым доступом: ${d.withAccess}`,
  ];
  const silent = d.people.filter((p) => !p.answered && !p.requested && !p.withAccess).length;
  if (silent) lines.push(`<i>Ещё не получили ни слова от менеджера: ${silent}.</i>`);
  if (d.people.length) {
    lines.push("", "<b>Кто это</b> (сначала те, кто ждёт):");
    for (const p of d.people.slice(0, LISTED))
      lines.push(`• ${who(p)} · ${since(p.hoursSinceStart)} · ${marks(p)}`);
    if (d.people.length > LISTED) lines.push(`…и ещё ${d.people.length - LISTED}`);
    lines.push(
      "",
      d.people.length > CARDS_SHOWN
        ? `<i>Ниже карточки первых ${CARDS_SHOWN} с кнопками. Остальных откройте кнопкой с именем.</i>`
        : "<i>Ниже карточка каждого с кнопками управления.</i>",
      "<i>Эта сводка в любой момент: /newcomers</i>",
    );
  }
  return lines.join("\n");
}

/** Buttons for people who did not get a card of their own. */
export function newcomerDigestKeyboard(d: NewcomerDigest) {
  const rest = d.people.slice(CARDS_SHOWN, LISTED);
  if (!rest.length) return undefined;
  return {
    inline_keyboard: rest.map((p) => [
      { text: `👤 ${p.name}`.slice(0, 60), callback_data: `nu:open:${p.clientId}` },
    ]),
  };
}

/** A newcomer's card: the same management buttons as the new-user alert. */
export function newcomerCardText(p: Newcomer, sourceLabel: string | null): string {
  return [
    `👤 ${who(p)}`,
    `Пришёл: ${since(p.hoursSinceStart)} · источник: ${sourceLabel ?? "нашёл бота сам"}`,
    p.viewed.length
      ? `Смотрел анкеты: ${esc(p.viewed.slice(0, 5).join(", "))}${p.viewed.length > 5 ? ` и ещё ${p.viewed.length - 5}` : ""}`
      : p.looked
        ? "Открывал приложение"
        : "Анкеты пока не смотрел",
    `Менеджер: ${p.answered ? "уже писал" : "ещё не писал"} · заявка: ${p.requested ? "есть" : "нет"} · доступ: ${p.withAccess ? "открыт" : "нет"}`,
  ].join("\n");
}
