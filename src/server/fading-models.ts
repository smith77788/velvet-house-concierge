import { dbAvailable, getSettings, sql } from "./db";
import { escapeHtml } from "./html";
import { ensureModelAgentSchema } from "./model-agent";
import { ensureModelChatSchema } from "./model-chat";

// "Пора написать модели": profiles whose person is drifting away before the
// catalogue shows it. Guests still see the profile and still write, but the
// model lets her agent's questions expire, leaves guests' chat messages
// unanswered, or nobody has touched the profile for months. Each of these
// costs requests quietly; a manager's message usually brings her back.
// Sent to managers once a week (Wednesday), off with /set fading_models 0.

export const FADING_SETTING = "fading_models";
/** Wednesday (ISO weekday 3). */
export const FADING_WEEKDAY = 3;
/** The window the signals are counted in. */
export const FADING_DAYS = 14;
/** Agent questions left to expire, with none answered, that make a signal. */
export const EXPIRED_ASKS = 2;
/** Guests' chats where the last word is the guest's, a day old or more. */
export const SILENT_CHATS = 2;
/** A profile nobody touched for this long. */
export const UNTOUCHED_DAYS = 60;

export async function fadingEnabled(): Promise<boolean> {
  const s = await getSettings().catch(() => ({}) as Record<string, string>);
  return (s[FADING_SETTING] ?? "").trim() !== "0";
}

export type FadingModel = {
  id: string;
  name: string;
  /** Requests for the profile in the window: what her silence costs. */
  leads: number;
  expiredAsks: number;
  answeredAsks: number;
  silentChats: number;
  untouchedDays: number;
};

export type FadingReason = "agent" | "chats" | "untouched";

export function fadingReasons(m: FadingModel): FadingReason[] {
  const r: FadingReason[] = [];
  if (m.expiredAsks >= EXPIRED_ASKS && m.answeredAsks === 0) r.push("agent");
  if (m.silentChats >= SILENT_CHATS) r.push("chats");
  if (m.untouchedDays >= UNTOUCHED_DAYS) r.push("untouched");
  return r;
}

export async function getFadingModels(limit = 10): Promise<FadingModel[]> {
  if (!dbAvailable()) return [];
  await ensureModelAgentSchema();
  await ensureModelChatSchema();
  const rows = await sql()<
    {
      id: string;
      name: string;
      leads: number;
      expired: number;
      answered: number;
      silent: number;
      untouched: number;
    }[]
  >`
    SELECT p.id::text AS id, p.name,
      (SELECT COUNT(*)::int FROM leads l
        WHERE l.profile_id::text = p.id::text
          AND l.created_at > now() - make_interval(days => ${FADING_DAYS})) AS leads,
      (SELECT COUNT(*)::int FROM model_agent_asks a
        WHERE a.profile_id = p.id AND a.state = 'expired'
          AND a.created_at > now() - make_interval(days => ${FADING_DAYS})) AS expired,
      (SELECT COUNT(*)::int FROM model_agent_asks a
        WHERE a.profile_id = p.id AND a.state IN ('yes', 'no')
          AND a.created_at > now() - make_interval(days => ${FADING_DAYS})) AS answered,
      (SELECT COUNT(*)::int FROM model_chats c
        JOIN LATERAL (SELECT m.sender, m.created_at FROM model_chat_messages m
          WHERE m.chat_id = c.id ORDER BY m.id DESC LIMIT 1) lm ON true
        WHERE c.profile_id = p.id AND lm.sender = 'client'
          AND lm.created_at < now() - interval '24 hours'
          AND lm.created_at > now() - make_interval(days => ${FADING_DAYS})) AS silent,
      EXTRACT(DAY FROM now() - p.updated_at)::int AS untouched
    FROM profiles p
    WHERE p.status = 'published'`;
  return rows
    .map((r) => ({
      id: r.id,
      name: r.name,
      leads: r.leads,
      expiredAsks: r.expired,
      answeredAsks: r.answered,
      silentChats: r.silent,
      untouchedDays: r.untouched,
    }))
    .filter((m) => fadingReasons(m).length > 0)
    .sort(
      (a, b) =>
        fadingReasons(b).length - fadingReasons(a).length ||
        b.leads - a.leads ||
        a.name.localeCompare(b.name),
    )
    .slice(0, limit);
}

const REASON_TEXT: Record<FadingReason, (m: FadingModel) => string> = {
  agent: (m) => `не ответила агенту ${m.expiredAsks} раз`,
  chats: (m) => `${m.silentChats} гостей ждут ответа в чате`,
  untouched: (m) => `анкету не обновляли ${m.untouchedDays} дн.`,
};

export function fadingText(list: FadingModel[]): string {
  return [
    "🌙 <b>Пора написать моделям</b>",
    "",
    `Анкеты на сайте, гости пишут, а модель за ${FADING_DAYS} дней пропала:`,
    ...list.map(
      (m) =>
        `• <b>${escapeHtml(m.name)}</b>: ${fadingReasons(m)
          .map((r) => REASON_TEXT[r](m))
          .join(", ")}${m.leads ? ` · заявок: ${m.leads}` : ""}`,
    ),
    "",
    "Короткое сообщение от менеджера обычно возвращает модель. Если она больше не работает, скройте анкету, чтобы гости не получали отказы.",
  ].join("\n");
}
